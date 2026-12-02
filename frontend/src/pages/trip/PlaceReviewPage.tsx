import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays } from "lucide-react";

import { confirmTripStage, saveTripPlaces } from "../../api";
import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import AddPlaceControl from "../../components/trip/AddPlaceControl";
import PlaceEditControls from "../../components/trip/PlaceEditControls";
import TripDatesForm from "../../components/trip/TripDatesForm";
import TripDaySection from "../../components/trip/TripDaySection";
import TripReviewBar, { changedDaysText } from "../../components/trip/TripReviewBar";
import { ANCHOR_META, AnchorStop, MealStop, PlaceStop, dayAnchorKinds, type AnchorKind } from "../../components/trip/TripStops";
import {
  MAX_TRIP_DAYS,
  addPlace,
  findPlaceDay,
  insertPlaceAfter,
  movePlace,
  moveWithinDay,
  removeDay,
  removePlace,
  resizeDays,
  setActivity,
  swapDays,
  toRestaurantPlace,
  toTripPlace
} from "../../lib/placesDraft";
import { PLACE_LOAD_ERROR, toSelectedPlace, type AutocompletePlace } from "../../lib/selectedPlace";
import { addDays, countTripDays, formatDays, formatTripDate, formatTripLength } from "../../lib/tripFormat";
import { mapFallbackQuery, toMapPoint } from "../../lib/tripMap";
import type {
  PlanRoutePoint,
  SelectedPlace,
  TripDates,
  TripDayPlaces,
  TripPlace,
  TripPlacesDocument,
  TripWithRun
} from "../../types";
import type { TripStagePageProps } from "./tripStagePage";
import { useUnsavedEdits } from "./useUnsavedEdits";
import { usePlaceAnchorPickers } from "./usePlaceAnchorPickers";
import { type RestaurantPickRequest, useRestaurantPicker } from "./useRestaurantPicker";

interface PlaceReviewPageProps extends TripStagePageProps {
  // A가 끝나기 전(실행 중·실패)에는 없다
  places: TripPlacesDocument | null;
  // 저장하지 않은 편집이 있는지 알린다. 페이지를 떠날 때 확인하는 데 쓴다
  onDirtyChange: (dirty: boolean) => void;
}

const ANCHOR_KINDS: AnchorKind[] = ["hotel", "arrival", "departure"];

// 출발지·도착지 종류에 맞는 숙소·공항. 직접 일정에서 아직 고르지 않았으면 null
function anchorPlace(places: TripPlacesDocument, kind: AnchorKind): SelectedPlace | null {
  if (kind === "hotel") {
    return places.hotel;
  }
  return kind === "arrival" ? places.arrival_airport : places.departure_airport;
}

// 그날 관광지들의 도시를 처음 나온 순서대로 중복 없이 모은다. 도시가 없는 관광지는 건너뛴다
function dayCities(dayPlaces: TripDayPlaces): string[] {
  return [...new Set(dayPlaces.places.flatMap((place) => (place.city ? [place.city] : [])))];
}

// 고른 날의 지도 마커: 출발지 → 관광지·식당(장소 문서 순서) → 도착지. 아직 고르지 않은 숙소·공항은 빼고 그린다.
// 지도는 관광지 마커에만 순서 번호를 붙인다
function placeMapPoints(places: TripPlacesDocument, day: number, lastDay: number): PlanRoutePoint[] {
  const anchors = dayAnchorKinds(day, lastDay);
  const anchorPoints = (kind: AnchorKind) => {
    const place = anchorPlace(places, kind);
    return place ? [toMapPoint(place, kind === "hotel" ? "hotel" : "airport")] : [];
  };

  return [
    ...anchorPoints(anchors.start),
    ...places.days[day - 1].places.map((place) => toMapPoint(place, place.kind === "restaurant" ? "restaurant" : "attraction")),
    ...anchorPoints(anchors.end)
  ];
}

// 카드의 순서 번호. 지도 마커처럼 관광지에만 붙이고 식당은 번호 없이 둔다.
// kind가 생기기 전에 저장한 문서는 장소에 kind가 없어 식당이 아니면 관광지로 센다
function attractionNumbers(places: TripPlace[]): Array<number | null> {
  let count = 0;
  return places.map((place) => (place.kind === "restaurant" ? null : ++count));
}

// 관광지 주변 식당 넣기 창 내용: 관광지 중심, 정한 날짜가 있으면 그날 영업시간, 여행에 이미 넣은 장소
function nearbyPickRequest(
  places: TripPlacesDocument,
  day: number,
  place: TripPlace,
  travelDate: string | null
): RestaurantPickRequest {
  const usedBy = new Map(
    places.days.flatMap((dayPlaces) => dayPlaces.places.map((item) => [item.place_id, `${dayPlaces.day}일차`] as const))
  );
  return {
    title: `${day}일차 주변 식당 넣기`,
    subtitle: (
      <>
        <strong>{place.place_name}</strong> 근처 · 고른 식당은 이 관광지 바로 뒤에 들어가요
      </>
    ),
    confirmLabel: "이 식당 넣기",
    mapPickLabel: "식당으로 넣기",
    center: { latitude: place.latitude, longitude: place.longitude },
    travelDate,
    meal: null,
    currentRestaurant: null,
    usedBy
  };
}

// 편집본이 저장된 문서와 같은지. 둘 다 서버 JSON에서 칸 순서를 유지한 채 바꾼 값이라 문자열로 비교한다
function isSameDocument(left: TripPlacesDocument, right: TripPlacesDocument): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

// 직접 일정에 저장된 여행 날짜. 정하지 않았으면 null이고, AI 계획의 날짜는 일차 정보(trip_days)에 있어 쓰지 않는다
function savedTripDates(data: TripWithRun): TripDates | null {
  const { trip } = data;
  if (trip.mode === "ai" || trip.input.entry_date === null) {
    return null;
  }
  return { entry_date: trip.input.entry_date, departure_date: trip.input.departure_date };
}

function isSameDates(left: TripDates | null, right: TripDates | null): boolean {
  return left?.entry_date === right?.entry_date && left?.departure_date === right?.departure_date;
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
  const { trip } = data;
  // 직접 일정은 날짜를 정하고 일차를 더하거나 뺄 수 있으며, 동선을 자동으로 만들지 않는다
  const manual = trip.mode === "manual";
  const [draft, setDraft] = useState(places);
  // 직접 일정에서 정하거나 바꾼 여행 날짜. 바꾸지 않았으면 null
  const [dateChange, setDateChange] = useState<TripDates | null>(null);
  const [dateFormOpen, setDateFormOpen] = useState(false);
  // 관광지 검색창을 연 일차
  const [addingDay, setAddingDay] = useState<number | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const savedPlacesRef = useRef(places);

  // 편집하지 않은 상태에서 저장된 문서가 바뀌면(다른 곳에서 저장, 거절된 뒤 다시 불러오기) 편집본도 따라간다
  useEffect(() => {
    setDraft((current) => (isSameDocument(current, savedPlacesRef.current) ? places : current));
    savedPlacesRef.current = places;
  }, [places]);

  const savedDates = savedTripDates(data);
  const tripDates = dateChange ?? savedDates;
  const lastDay = draft.days.length;
  const dirty = dateChange !== null || !isSameDocument(draft, places);
  // 실행 중에는 고칠 수 없다(서버도 실행 중인 여행의 저장을 거절한다)
  const canEdit = data.status !== "running";

  useUnsavedEdits(dirty, onDirtyChange);

  // 일차별 날짜와 이동만 하는 날. AI 계획은 여행 입력으로 계산한 일차 정보를 쓴다.
  // 직접 일정은 입출국 시각이 없어 일차 정보가 없으므로, 정한 입국일부터 하루씩 세고(날짜를 정하지 않았으면 없음)
  // 이동만 하는 날도 없다
  const dayInfos = data.trip_days
    ? data.trip_days.map((tripDay) => ({ travelDate: tripDay.travel_date, moveOnly: tripDay.move_only }))
    : draft.days.map((dayPlaces) => ({
        travelDate: tripDates ? addDays(tripDates.entry_date, dayPlaces.day - 1) : null,
        moveOnly: false
      }));
  // 다른 곳에서 일차를 줄였으면 고른 날이 여행보다 뒤일 수 있어 마지막 날로 보여 준다
  const mapDay = Math.min(selectedDay, lastDay);
  const mapPoints = useMemo(() => placeMapPoints(draft, mapDay, lastDay), [draft, mapDay, lastDay]);
  // 관광지를 넣을 수 있는 날(이동만 하는 날 제외)
  const placeDays = dayInfos.flatMap((info, index) => (info.moveOnly ? [] : [index + 1]));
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
  const restaurantPicker = useRestaurantPicker();

  // 관광지 주변 식당 창을 연다(직접 일정). 고른 식당은 그 관광지 바로 뒤에 넣고, 이미 여행에 있는 장소는 넣지 않는다
  function openNearbyRestaurants(day: number, place: TripPlace, travelDate: string | null) {
    // 다른 날에서 열면 날만 바꾸고 지도는 찾는 반경에 맞춘다
    if (day !== selectedDay) {
      onSelectDay(day, false);
    }
    restaurantPicker.open(nearbyPickRequest(draft, day, place, travelDate), (restaurant) => {
      const existingDay = findPlaceDay(draft, restaurant.google_place_id);
      if (existingDay !== null) {
        return `이미 ${existingDay}일차에 있는 장소예요: ${restaurant.name}`;
      }
      updateDraft(insertPlaceAfter(draft, day, place.place_id, toRestaurantPlace(restaurant)));
      return null;
    });
  }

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

  // 여행 날짜를 바꾼다. 저장된 날짜로 돌아왔으면 바꾸지 않은 상태다
  function changeDates(next: TripDates) {
    setDateChange(isSameDates(next, savedDates) ? null : next);
  }

  // 일차를 줄여 고른 날이 여행보다 뒤가 되면 마지막 날을 고른다
  function keepSelectedDayWithin(dayCount: number) {
    if (selectedDay > dayCount) {
      onSelectDay(dayCount);
    }
  }

  // 정한 날짜의 기간만큼 일차를 맞춘다. 지워지는 뒷날에 장소가 있으면 함께 지울지 묻는다
  function applyTripDates(next: TripDates) {
    const dayCount = countTripDays(next.entry_date, next.departure_date);
    const removedDays = draft.days.slice(dayCount).filter((dayPlaces) => dayPlaces.places.length > 0);
    const removedPlaceCount = removedDays.reduce((count, dayPlaces) => count + dayPlaces.places.length, 0);
    if (
      removedPlaceCount > 0 &&
      !window.confirm(
        `${formatDays(removedDays.map((dayPlaces) => dayPlaces.day))} 장소 ${removedPlaceCount}곳이 함께 지워져요. 날짜를 바꿀까요?`
      )
    ) {
      return;
    }
    updateDraft(resizeDays(draft, dayCount));
    changeDates(next);
    setDateFormOpen(false);
    keepSelectedDayWithin(dayCount);
  }

  // 맨 뒤에 빈 날을 더한다. 날짜를 정했으면 출국일을 하루 늦춘다
  function addDay() {
    updateDraft(resizeDays(draft, lastDay + 1));
    if (tripDates) {
      changeDates({ ...tripDates, departure_date: addDays(tripDates.departure_date, 1) });
    }
  }

  // 그날과 그날 장소를 지우고 뒷날들을 하루씩 당긴다. 날짜를 정했으면 출국일을 하루 앞당긴다
  function deleteDay(day: number) {
    const placeCount = draft.days[day - 1].places.length;
    if (placeCount > 0 && !window.confirm(`${day}일차와 그날 장소 ${placeCount}곳을 지울까요?`)) {
      return;
    }
    updateDraft(removeDay(draft, day));
    if (tripDates) {
      changeDates({ ...tripDates, departure_date: addDays(tripDates.departure_date, -1) });
    }
    keepSelectedDayWithin(lastDay - 1);
  }

  async function save(): Promise<TripWithRun | null> {
    const result = await runAction(() => saveTripPlaces(trip.id, trip.revision, draft, dateChange));
    if (result) {
      // 서버가 다듬은 값(비운 활동 → 일반 관람 등)으로 편집본을 맞춘다. 장소를 저장한 응답에는 장소 문서가 있다
      setDraft(result.trip.places!);
      setDateChange(null);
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

  // 직접 일정은 동선을 자동으로 만들지 않아 확정 안내가 없다
  const reviewing = !manual && data.status === "review" && trip.stage === "places";
  const laterResultsExist = trip.stage === "routes" || trip.stage === "schedule";
  const reviewMessage = dirty
    ? "저장하지 않은 편집이 있어요."
    : trip.routes
      ? "저장한 장소로 동선을 다시 만들어요."
      : "장소 계획이 끝났어요. 도시와 관광지를 확인한 뒤 동선을 만들어요.";
  const infoTitle = manual ? "날짜와 숙소·공항" : "숙소와 공항";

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
                  {manual ? null : (
                    <button type="button" className="trip-primary-button" disabled={actionPending} onClick={saveAndConfirm}>
                      이 장소로 동선 만들기
                    </button>
                  )}
                </TripReviewBar>
              ) : null}
              {editError ? <p className="trip-action-error">{editError}</p> : null}
            </div>
          ) : null}

          <section className="schedule-info-card" aria-label={infoTitle}>
            <div className="schedule-info-head">
              <h3>{infoTitle}</h3>
            </div>
            <ul className="schedule-info-list">
              {manual ? (
                <>
                  <li className="schedule-info-item">
                    <div className="schedule-info-main">
                      <span className="schedule-info-icon-wrap schedule-info-icon-wrap-dates">
                        <CalendarDays className="schedule-info-icon" aria-hidden="true" />
                      </span>
                      <p className="schedule-info-label">여행 날짜</p>
                      <p className={`schedule-info-value ${tripDates ? "" : "is-unset"}`.trim()}>
                        {tripDates
                          ? `${formatTripDate(tripDates.entry_date)} ~ ${formatTripDate(tripDates.departure_date)} · ${formatTripLength(
                              countTripDays(tripDates.entry_date, tripDates.departure_date)
                            )}`
                          : "미정"}
                      </p>
                    </div>
                    {canEdit && !dateFormOpen ? (
                      <button
                        type="button"
                        className="schedule-info-change-button"
                        disabled={actionPending}
                        onClick={() => setDateFormOpen(true)}
                      >
                        {tripDates ? "날짜 바꾸기" : "날짜 정하기"}
                      </button>
                    ) : null}
                  </li>
                  {canEdit && dateFormOpen ? (
                    <li>
                      <TripDatesForm
                        dates={tripDates}
                        dayCount={lastDay}
                        disabled={actionPending}
                        onApply={applyTripDates}
                        onCancel={() => setDateFormOpen(false)}
                      />
                    </li>
                  ) : null}
                </>
              ) : null}
              {ANCHOR_KINDS.map((kind) => {
                const place = anchorPlace(draft, kind);
                return (
                  <li key={kind} className={`schedule-info-item schedule-info-item-${kind}`}>
                    <div className="schedule-info-main">
                      <span className={`schedule-info-icon-wrap schedule-info-icon-wrap-${kind}`}>
                        <img className="schedule-info-icon" src={ANCHOR_META[kind].icon} alt="" />
                      </span>
                      <p className="schedule-info-label">{ANCHOR_META[kind].label}</p>
                      <p className={`schedule-info-value ${place ? "" : "is-unset"}`.trim()}>{place?.place_name ?? "미정"}</p>
                    </div>
                    {canEdit ? (
                      <button
                        type="button"
                        className="schedule-info-change-button"
                        disabled={actionPending}
                        onClick={() => (kind === "hotel" ? pickers.openHotelPicker() : pickers.openAirportPicker(kind))}
                      >
                        {place ? "변경" : "고르기"}
                      </button>
                    ) : null}
                  </li>
                );
              })}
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
              // 장소 문서와 일차별 날짜는 모두 여행의 모든 일차를 같은 순서로 담는다
              const { travelDate, moveOnly } = dayInfos[day - 1];
              const anchors = dayAnchorKinds(day, lastDay);
              const cities = dayCities(dayPlaces);
              // 첫날·마지막 날은 입출국 공항 때문에 순서를 바꾸지 않아, 중간 일차가 둘 이상인 4일 이상 여행에서만 바꾼다
              const swappable = canEdit && day > 1 && day < lastDay && lastDay >= 4;
              // 일차 삭제는 직접 일정에서 한다. 하루는 남긴다
              const deletable = canEdit && manual && lastDay > 1;
              const moveTargets = placeDays.filter((targetDay) => targetDay !== day);
              const numbers = attractionNumbers(dayPlaces.places);

              return (
                <TripDaySection
                  key={day}
                  day={day}
                  travelDate={travelDate}
                  badge={!dirty && data.changed_days?.includes(day) ? "다시 만들 날" : undefined}
                  actions={
                    swappable || deletable ? (
                      <>
                        {swappable ? (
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
                        ) : null}
                        {deletable ? (
                          <button
                            type="button"
                            className="day-remove-button"
                            disabled={actionPending}
                            onClick={() => deleteDay(day)}
                          >
                            일차 삭제
                          </button>
                        ) : null}
                      </>
                    ) : undefined
                  }
                  detail={cities.length > 0 ? cities.join(" → ") : undefined}
                  moveOnly={moveOnly}
                  selected={day === selectedDay}
                  onSelect={onSelectDay}
                >
                  {!moveOnly && dayPlaces.places.length === 0 ? (
                    <p className="trip-day-note">방문할 관광지가 없어요.</p>
                  ) : null}
                  <ul className="itinerary-stop-list">
                    <AnchorStop kind={anchors.start} placeName={anchorPlace(draft, anchors.start)?.place_name ?? null} />
                    {dayPlaces.places.map((place, index) => {
                      const number = numbers[index];
                      const controls = canEdit ? (
                        <PlaceEditControls
                          place={place}
                          moveTargets={moveTargets}
                          disabled={actionPending}
                          onActivityChange={(activity) => updateDraft(setActivity(draft, day, place.place_id, activity))}
                          onMove={(targetDay) => updateDraft(movePlace(draft, day, place.place_id, targetDay))}
                          onRemove={() => updateDraft(removePlace(draft, day, place.place_id))}
                          // 직접 일정은 사용자가 정한 순서가 방문 순서라 그날 안에서 순서를 바꾼다
                          order={
                            manual
                              ? {
                                  canMoveUp: index > 0,
                                  canMoveDown: index < dayPlaces.places.length - 1,
                                  onMoveUp: () => updateDraft(moveWithinDay(draft, day, index, -1)),
                                  onMoveDown: () => updateDraft(moveWithinDay(draft, day, index, 1))
                                }
                              : undefined
                          }
                          onShowNearbyRestaurants={
                            manual && number !== null ? () => openNearbyRestaurants(day, place, travelDate) : undefined
                          }
                        />
                      ) : null;
                      return number === null ? (
                        <MealStop key={place.place_id} title={place.place_name}>
                          {controls}
                        </MealStop>
                      ) : (
                        <PlaceStop
                          key={place.place_id}
                          number={number}
                          title={place.place_name}
                          badge={place.request_id ? "요청한 장소" : undefined}
                          memo={canEdit ? undefined : place.planned_activity}
                        >
                          {controls}
                        </PlaceStop>
                      );
                    })}
                    <AnchorStop kind={anchors.end} placeName={anchorPlace(draft, anchors.end)?.place_name ?? null} />
                  </ul>
                  {canEdit && !moveOnly ? (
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
            {canEdit && manual ? (
              lastDay < MAX_TRIP_DAYS ? (
                <div className="plan-add-schedule-row">
                  <button type="button" className="plan-add-schedule-button" disabled={actionPending} onClick={addDay}>
                    <span className="plan-add-schedule-button-content">
                      <span className="plan-add-schedule-icon" aria-hidden="true">
                        +
                      </span>
                      <span className="plan-add-schedule-label">일차 추가</span>
                    </span>
                  </button>
                </div>
              ) : (
                <p className="trip-day-note">일정은 최대 {MAX_TRIP_DAYS}일까지 만들 수 있어요.</p>
              )
            ) : null}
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
      drawers={
        canEdit ? (
          <>
            {pickers.drawers}
            {restaurantPicker.drawer}
          </>
        ) : null
      }
      map={
        <GooglePlanMap
          points={mapPoints}
          fallbackQuery={mapFallbackQuery(trip.input.prefecture)}
          routeFitRequestId={mapFitRequestId}
          itineraryDayOptions={placeDays.map((placeDay) => ({ dayIndex: placeDay, label: `${placeDay}일차` }))}
          // 지도에서 장소를 눌러 "N일차에 추가"할 수 있다(고칠 수 있을 때만)
          onAddPlaceToDayFromMap={canEdit && !actionPending ? addSelectedPlace : undefined}
          {...pickers.mapProps}
          // 식당 창을 연 동안은 지도에서 누른 장소를 "식당으로 넣기"로 고른다
          {...restaurantPicker.mapProps}
        />
      }
    />
  );
}
