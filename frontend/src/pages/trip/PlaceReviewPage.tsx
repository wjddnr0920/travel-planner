import { useEffect, useMemo, useRef, useState } from "react";

import { confirmTripStage, saveTripPlaces } from "../../api";
import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import AddPlaceControl from "../../components/trip/AddPlaceControl";
import PlaceEditControls from "../../components/trip/PlaceEditControls";
import TripDaySection from "../../components/trip/TripDaySection";
import TripReviewBar, { changedDaysText } from "../../components/trip/TripReviewBar";
import { ANCHOR_META, AnchorStop, PlaceStop, dayAnchorKinds, type AnchorKind } from "../../components/trip/TripStops";
import {
  addPlace,
  findPlaceDay,
  movePlace,
  removePlace,
  setActivity,
  swapDays,
  toTripPlace
} from "../../lib/placesDraft";
import { PLACE_LOAD_ERROR, toSelectedPlace, type AutocompletePlace } from "../../lib/selectedPlace";
import { mapFallbackQuery, toMapPoint } from "../../lib/tripMap";
import type { PlanRoutePoint, SelectedPlace, TripDayPlaces, TripPlacesDocument, TripWithRun } from "../../types";
import type { TripStagePageProps } from "./tripStagePage";
import { usePlaceAnchorPickers } from "./usePlaceAnchorPickers";

interface PlaceReviewPageProps extends TripStagePageProps {
  // A가 끝나기 전(실행 중·실패)에는 없다
  places: TripPlacesDocument | null;
  // 저장하지 않은 편집이 있는지 알린다. 페이지를 떠날 때 확인하는 데 쓴다
  onDirtyChange: (dirty: boolean) => void;
}

const ANCHOR_KINDS: AnchorKind[] = ["hotel", "arrival", "departure"];

// 출발지·도착지 종류에 맞는 숙소·공항
function anchorPlace(places: TripPlacesDocument, kind: AnchorKind): SelectedPlace {
  if (kind === "hotel") {
    return places.hotel;
  }
  return kind === "arrival" ? places.arrival_airport : places.departure_airport;
}

// 그날 관광지들의 도시를 처음 나온 순서대로 중복 없이 모은다. 도시가 없는 관광지는 건너뛴다
function dayCities(dayPlaces: TripDayPlaces): string[] {
  return [...new Set(dayPlaces.places.flatMap((place) => (place.city ? [place.city] : [])))];
}

// 고른 날의 지도 마커: 출발지 → 관광지(장소 문서 순서) → 도착지
function placeMapPoints(places: TripPlacesDocument, day: number, lastDay: number): PlanRoutePoint[] {
  const anchors = dayAnchorKinds(day, lastDay);
  const pointType = (kind: AnchorKind) => (kind === "hotel" ? "hotel" : "airport");

  return [
    toMapPoint(anchorPlace(places, anchors.start), pointType(anchors.start)),
    ...places.days[day - 1].places.map((place) => toMapPoint(place, "attraction")),
    toMapPoint(anchorPlace(places, anchors.end), pointType(anchors.end))
  ];
}

// 편집본이 저장된 문서와 같은지. 둘 다 서버 JSON에서 칸 순서를 유지한 채 바꾼 값이라 문자열로 비교한다
function isSameDocument(left: TripPlacesDocument, right: TripPlacesDocument): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

// ① 장소: 숙소·공항과 일차별 관광지를 확인하고 고친 뒤 저장·확정한다
export default function PlaceReviewPage(props: PlaceReviewPageProps) {
  if (props.places === null) {
    // A가 끝나기 전에는 진행 상태만 보여 준다
    return (
      <PlannerLayout
        rail={props.rail}
        sidebar={props.head}
        map={
          <GooglePlanMap
            points={[]}
            fallbackQuery={mapFallbackQuery(props.data.trip.input.prefecture)}
            routeFitRequestId={props.mapFitRequestId}
            showSearchPanel={false}
            showMapPlaceSearch={false}
          />
        }
      />
    );
  }

  return <PlaceEditor {...props} places={props.places} />;
}

interface PlaceEditorProps extends PlaceReviewPageProps {
  places: TripPlacesDocument;
}

// 장소 문서 편집. 편집은 화면의 편집본에만 반영하고 [저장]이나 확정할 때 서버에 저장한다
function PlaceEditor({
  data,
  places,
  selectedDay,
  onSelectDay,
  mapFitRequestId,
  rail,
  head,
  actionPending,
  runAction,
  onDirtyChange
}: PlaceEditorProps) {
  const { trip, trip_days: tripDays } = data;
  const lastDay = tripDays.length;
  const [draft, setDraft] = useState(places);
  // 관광지 검색창을 연 일차
  const [addingDay, setAddingDay] = useState<number | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const savedPlacesRef = useRef(places);

  // 편집하지 않은 상태에서 저장된 문서가 바뀌면(다른 곳에서 저장, 거절된 뒤 다시 불러오기) 편집본도 따라간다
  useEffect(() => {
    setDraft((current) => (isSameDocument(current, savedPlacesRef.current) ? places : current));
    savedPlacesRef.current = places;
  }, [places]);

  const dirty = !isSameDocument(draft, places);
  // 실행 중에는 고칠 수 없다(서버도 실행 중인 여행의 저장을 거절한다)
  const canEdit = data.status !== "running";

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  // 저장하지 않은 편집이 있으면 새로고침·창 닫기 전에 브라우저가 묻는다
  useEffect(() => {
    if (!dirty) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // 브라우저마다 preventDefault와 returnValue 중 하나만 보는 경우가 있다
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const mapPoints = useMemo(() => placeMapPoints(draft, selectedDay, lastDay), [draft, selectedDay, lastDay]);
  // 관광지를 넣을 수 있는 날(이동만 하는 날 제외)
  const placeDays = tripDays.filter((tripDay) => !tripDay.move_only).map((tripDay) => tripDay.day);
  const requestIdByPlaceId = new Map(
    (draft.ai_notes?.requested_places ?? []).map((requested) => [requested.place_id, requested.request_id])
  );
  // 요청 장소를 다시 넣었으면 넣지 못한 요청 장소에서 뺀다
  const includedRequestIds = new Set(
    draft.days.flatMap((dayPlaces) => dayPlaces.places.flatMap((place) => (place.request_id ? [place.request_id] : [])))
  );
  const exclusions = (draft.ai_notes?.requested_place_exclusions ?? []).filter(
    (exclusion) => !includedRequestIds.has(exclusion.request_id)
  );

  function updateDraft(next: TripPlacesDocument) {
    setDraft(next);
    setEditError(null);
  }

  const pickers = usePlaceAnchorPickers({
    prefecture: trip.input.prefecture,
    hotel: draft.hotel,
    arrivalAirport: draft.arrival_airport,
    departureAirport: draft.departure_airport,
    onChange: (change) => updateDraft({ ...draft, ...change }),
    onError: setEditError
  });

  // 검색하거나 지도에서 고른 장소를 그날 맨 뒤에 넣는다. 이미 여행에 있는 장소는 넣지 않는다
  function addSelectedPlace(day: number, selection: AutocompletePlace) {
    const selected = toSelectedPlace(selection);
    if (!selected) {
      setEditError(PLACE_LOAD_ERROR);
      return;
    }
    const existingDay = findPlaceDay(draft, selected.place_id);
    if (existingDay !== null) {
      setEditError(`이미 ${existingDay}일차에 있는 장소예요: ${selected.place_name}`);
      return;
    }
    updateDraft(addPlace(draft, day, toTripPlace(selected, requestIdByPlaceId.get(selected.place_id) ?? null)));
    setAddingDay(null);
    onSelectDay(day);
  }

  async function save(): Promise<TripWithRun | null> {
    const result = await runAction(() => saveTripPlaces(trip.id, trip.revision, draft));
    if (result) {
      // 서버가 다듬은 값(비운 활동 → 일반 관람 등)으로 편집본을 맞춘다. 장소를 저장한 응답에는 장소 문서가 있다
      setDraft(result.trip.places!);
    }
    return result;
  }

  // 저장하지 않은 편집이 있으면 먼저 저장하고, 그 문서로 동선을 만든다
  async function saveAndConfirm() {
    let revision = trip.revision;
    if (dirty) {
      const saved = await save();
      if (!saved) {
        return;
      }
      revision = saved.trip.revision;
    }
    await runAction(() => confirmTripStage(trip.id, "places", revision));
  }

  const reviewing = data.status === "review" && trip.stage === "places";
  const laterResultsExist = trip.stage === "routes" || trip.stage === "schedule";
  const reviewMessage = dirty
    ? "저장하지 않은 편집이 있어요."
    : trip.routes
      ? "저장한 장소로 동선을 다시 만들어요."
      : "장소 계획이 끝났어요. 도시와 관광지를 확인한 뒤 동선을 만들어요.";

  return (
    <PlannerLayout
      rail={rail}
      sidebar={
        <>
          {head}
          {canEdit && (dirty || reviewing || editError) ? (
            <div className="trip-edit-sticky">
              {dirty || reviewing ? (
                <TripReviewBar
                  message={reviewMessage}
                  notes={
                    dirty
                      ? [laterResultsExist ? "저장하면 동선·시간표를 다시 확정해야 해요. 확정할 때 바뀐 날만 다시 만들어요." : null]
                      : [changedDaysText(data.changed_days, "동선을")]
                  }
                >
                  {dirty ? (
                    <button type="button" className="trip-secondary-button" disabled={actionPending} onClick={save}>
                      저장
                    </button>
                  ) : null}
                  <button type="button" className="trip-primary-button" disabled={actionPending} onClick={saveAndConfirm}>
                    이 장소로 동선 만들기
                  </button>
                </TripReviewBar>
              ) : null}
              {editError ? <p className="trip-action-error">{editError}</p> : null}
            </div>
          ) : null}

          <section className="schedule-info-card" aria-label="숙소와 공항">
            <div className="schedule-info-head">
              <h3>숙소와 공항</h3>
            </div>
            <ul className="schedule-info-list">
              {ANCHOR_KINDS.map((kind) => (
                <li key={kind} className={`schedule-info-item schedule-info-item-${kind}`}>
                  <div className="schedule-info-main">
                    <span className={`schedule-info-icon-wrap schedule-info-icon-wrap-${kind}`}>
                      <img className="schedule-info-icon" src={ANCHOR_META[kind].icon} alt="" />
                    </span>
                    <p className="schedule-info-label">{ANCHOR_META[kind].label}</p>
                    <p className="schedule-info-value">{anchorPlace(draft, kind).place_name}</p>
                  </div>
                  {canEdit ? (
                    <button
                      type="button"
                      className="schedule-info-change-button"
                      disabled={actionPending}
                      onClick={() => (kind === "hotel" ? pickers.openHotelPicker() : pickers.openAirportPicker(kind))}
                    >
                      변경
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            {draft.ai_notes ? (
              <p className="trip-day-note">
                AI 추천 숙박 권역: {draft.ai_notes.hotel_area} · {draft.ai_notes.hotel_reason}
              </p>
            ) : null}
          </section>

          <div className="itinerary-stack">
            {draft.days.map((dayPlaces) => {
              const day = dayPlaces.day;
              // 장소 문서와 일차 정보는 모두 여행의 모든 일차를 같은 순서로 담는다
              const tripDay = tripDays[day - 1];
              const anchors = dayAnchorKinds(day, lastDay);
              const cities = dayCities(dayPlaces);
              // 첫날·마지막 날은 입출국 공항 때문에 순서를 바꿀 수 없어 4일 이상 여행의 중간 일차끼리만 바꾼다
              const swappable = canEdit && lastDay >= 4 && day > 1 && day < lastDay;
              const moveTargets = placeDays.filter((targetDay) => targetDay !== day);

              return (
                <TripDaySection
                  key={day}
                  day={day}
                  travelDate={tripDay.travel_date}
                  badge={!dirty && data.changed_days?.includes(day) ? "다시 만들 날" : undefined}
                  actions={
                    swappable ? (
                      <>
                        <button
                          type="button"
                          className="trip-day-move-button"
                          disabled={actionPending || day === 2}
                          aria-label={`${day}일차와 ${day - 1}일차 관광지 바꾸기`}
                          onClick={() => updateDraft(swapDays(draft, day, day - 1))}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="trip-day-move-button"
                          disabled={actionPending || day === lastDay - 1}
                          aria-label={`${day}일차와 ${day + 1}일차 관광지 바꾸기`}
                          onClick={() => updateDraft(swapDays(draft, day, day + 1))}
                        >
                          ↓
                        </button>
                      </>
                    ) : undefined
                  }
                  detail={cities.length > 0 ? cities.join(" → ") : undefined}
                  moveOnly={tripDay.move_only}
                  selected={day === selectedDay}
                  onSelect={onSelectDay}
                >
                  {!tripDay.move_only && dayPlaces.places.length === 0 ? (
                    <p className="trip-day-note">방문할 관광지가 없어요.</p>
                  ) : null}
                  <ul className="itinerary-stop-list">
                    <AnchorStop kind={anchors.start} placeName={anchorPlace(draft, anchors.start).place_name} />
                    {dayPlaces.places.map((place, index) => (
                      <PlaceStop
                        key={place.place_id}
                        number={index + 1}
                        title={place.place_name}
                        badge={place.request_id ? "요청한 장소" : undefined}
                        memo={canEdit ? undefined : place.planned_activity}
                      >
                        {canEdit ? (
                          <PlaceEditControls
                            place={place}
                            moveTargets={moveTargets}
                            disabled={actionPending}
                            onActivityChange={(activity) => updateDraft(setActivity(draft, day, place.place_id, activity))}
                            onMove={(targetDay) => updateDraft(movePlace(draft, day, place.place_id, targetDay))}
                            onRemove={() => updateDraft(removePlace(draft, day, place.place_id))}
                          />
                        ) : null}
                      </PlaceStop>
                    ))}
                    <AnchorStop kind={anchors.end} placeName={anchorPlace(draft, anchors.end).place_name} />
                  </ul>
                  {canEdit && !tripDay.move_only ? (
                    <AddPlaceControl
                      open={addingDay === day}
                      locationBiasQuery={trip.input.prefecture}
                      disabled={actionPending}
                      onOpen={() => setAddingDay(day)}
                      onClose={() => setAddingDay(null)}
                      onSelectPlace={(selection) => addSelectedPlace(day, selection)}
                    />
                  ) : null}
                </TripDaySection>
              );
            })}
          </div>

          {exclusions.length > 0 ? (
            <section className="trip-summary-section trip-planner-section">
              <h3 className="trip-summary-title">일정에 넣지 못한 요청 장소</h3>
              <ul className="trip-summary-list">
                {exclusions.map((exclusion, index) => (
                  <li key={`${exclusion.request_id}-${index}`} className="trip-summary-item">
                    <strong>{exclusion.place_name}</strong>
                    <span className="trip-summary-subtext">{exclusion.reason}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      }
      drawers={canEdit ? pickers.drawers : null}
      map={
        <GooglePlanMap
          points={mapPoints}
          fallbackQuery={mapFallbackQuery(trip.input.prefecture)}
          routeFitRequestId={mapFitRequestId}
          showSearchPanel={false}
          showMapPlaceSearch={false}
          itineraryDayOptions={placeDays.map((placeDay) => ({ dayIndex: placeDay, label: `${placeDay}일차` }))}
          // 지도에서 장소를 눌러 "N일차에 추가"할 수 있다(고칠 수 있을 때만)
          onAddPlaceToDayFromMap={canEdit && !actionPending ? addSelectedPlace : undefined}
          {...pickers.mapProps}
        />
      }
    />
  );
}
