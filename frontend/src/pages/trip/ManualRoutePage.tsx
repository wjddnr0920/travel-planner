import { useMemo } from "react";

import { saveTripPlaces } from "../../api";
import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import StopOrderButtons from "../../components/trip/StopOrderButtons";
import TripAnchorStrip from "../../components/trip/TripAnchorStrip";
import TripDaySection from "../../components/trip/TripDaySection";
import TripReviewBar, { ConflictReviewBar, StickyReviewBar } from "../../components/trip/TripReviewBar";
import { AnchorStop, MealStop, PlaceStop, dayAnchorKinds } from "../../components/trip/TripStops";
import { hasShownPhoto } from "../../lib/placePhotos";
import { isFoodPlace, moveWithinDay, nearestAttraction } from "../../lib/placesDraft";
import { addDays, formatDistance } from "../../lib/tripFormat";
import { mapFallbackQuery } from "../../lib/tripMap";
import type { TripPlace, TripPlacesDocument } from "../../types";
import { anchorPlace, changedDates, isSamePlaceEdits, placeMapPoints, savedPlaceEdits } from "./placesView";
import type { TripStagePageProps } from "./tripStagePage";
import { useEditDraft } from "./useEditDraft";
import { useOpenStops } from "./useOpenStops";
import { useUnsavedEdits } from "./useUnsavedEdits";

interface ManualRoutePageProps extends TripStagePageProps {
  places: TripPlacesDocument;
  // 저장하지 않은 편집이 있는지 알린다. 페이지를 떠날 때 확인하는 데 쓴다
  onDirtyChange: (dirty: boolean) => void;
  // 고치는 사이 다른 탭에서 장소나 날짜가 바뀌어 충돌을 알릴 때 부른다
  onEditConflict: () => void;
}

// 지도 마커처럼 관광지에만 붙이는 순서 번호. 식당·카페·바는 번호 없이 둔다
function attractionNumbers(places: TripPlace[]): Array<number | null> {
  let count = 0;
  return places.map((place) => (isFoodPlace(place) ? null : ++count));
}

// ② 동선(직접 일정, AI 없이): 장소 페이지에 모은 장소의 방문 순서를 앞으로·뒤로로 정하고 저장한다.
// 순서는 장소 문서의 순서이고, 시간표는 AI로 동선을 만든 뒤에 만들 수 있다
export default function ManualRoutePage({
  data,
  places,
  selectedDay,
  onSelectDay,
  mapFitRequestId,
  rail,
  head,
  actionPending,
  actionError,
  runAction,
  photoFor,
  onDirtyChange,
  onEditConflict
}: ManualRoutePageProps) {
  const { trip } = data;
  // 저장된 장소·날짜와 편집본. 고치는 사이 다른 탭에서 여행이 바뀌면 conflict(저장 대신 알림)
  const saved = useMemo(() => savedPlaceEdits(places, data), [places, data]);
  const { draft: edits, setDraft: setEdits, conflict, ownSave } = useEditDraft(saved, isSamePlaceEdits, onEditConflict);
  const { places: draft, dates: tripDates } = edits;

  const lastDay = draft.days.length;
  const dirty = !isSamePlaceEdits(edits, saved);
  // 실행 중에는 고칠 수 없다(서버도 실행 중인 여행의 저장을 거절한다)
  const canEdit = data.status !== "running";
  // 다른 곳에서 일차를 줄였으면 고른 날이 여행보다 뒤일 수 있어 마지막 날로 보여 준다
  const mapDay = Math.min(selectedDay, lastDay);
  const mapPoints = useMemo(() => placeMapPoints(draft, mapDay, lastDay), [draft, mapDay, lastDay]);
  const openStops = useOpenStops(selectedDay, onSelectDay);

  useUnsavedEdits(dirty, onDirtyChange);

  // 날짜는 이 페이지에서 바꾸지 않아, 다른 탭이 바꾼 날짜를 내 편집으로 덮어쓸 때만 함께 보낸다
  async function save() {
    const result = await ownSave(() =>
      runAction(() => saveTripPlaces(trip.id, trip.revision, draft, changedDates(edits, saved)))
    );
    if (result) {
      // 장소를 저장한 응답에는 장소 문서가 있다
      setEdits(savedPlaceEdits(result.trip.places!, result));
    }
  }

  function moveStop(day: number, index: number, delta: -1 | 1) {
    setEdits({ places: moveWithinDay(draft, day, index, delta), dates: tripDates });
  }

  return (
    <PlannerLayout
      rail={rail}
      sidebar={
        <>
          {head}
          <StickyReviewBar errors={[actionError]}>
            {canEdit && conflict ? (
              <ConflictReviewBar pending={actionPending} onReload={() => setEdits(saved)} onOverwrite={() => void save()} />
            ) : (
              <TripReviewBar
                message={dirty ? "저장하지 않은 편집이 있어요." : "직접 정한 순서예요."}
                notes={["시간표를 만들려면 ① 장소에서 [AI로 동선 만들기]를 눌러 주세요."]}
              >
                {canEdit && dirty ? (
                  <button type="button" className="trip-secondary-button" disabled={actionPending} onClick={save}>
                    저장
                  </button>
                ) : null}
              </TripReviewBar>
            )}
          </StickyReviewBar>

          <TripAnchorStrip label="숙소와 공항" places={draft} />

          <div className="itinerary-stack">
            {draft.days.map((dayPlaces) => {
              const day = dayPlaces.day;
              const anchors = dayAnchorKinds(day, lastDay);
              const numbers = attractionNumbers(dayPlaces.places);
              const lastIndex = dayPlaces.places.length - 1;

              return (
                <TripDaySection
                  key={day}
                  day={day}
                  travelDate={tripDates ? addDays(tripDates.entry_date, day - 1) : null}
                  moveOnly={false}
                  photoCredit={hasShownPhoto(photoFor, dayPlaces.places.map((place) => place.place_id))}
                  selected={day === selectedDay}
                  onSelect={onSelectDay}
                >
                  {dayPlaces.places.length === 0 ? (
                    <p className="trip-day-note">아직 넣은 장소가 없어요. 장소 페이지에서 넣어 주세요.</p>
                  ) : null}
                  <ol className="trip-stop-list">
                    <AnchorStop
                      kind={anchors.start}
                      placeName={anchorPlace(draft, anchors.start)?.place_name ?? null}
                      {...openStops.anchor(day, anchorPlace(draft, anchors.start)?.place_id ?? null)}
                    />
                    {dayPlaces.places.map((place, index) => {
                      const stopKey = `${day}:${place.place_id}`;
                      const order = canEdit ? (
                        <div className="trip-stop-actions">
                          <StopOrderButtons
                            name={place.place_name}
                            canMoveUp={index > 0}
                            canMoveDown={index < lastIndex}
                            disabled={actionPending}
                            onMoveUp={() => moveStop(day, index, -1)}
                            onMoveDown={() => moveStop(day, index, 1)}
                          />
                        </div>
                      ) : null;

                      // 식당·카페·바는 가장 가까운 관광지와 거리, 관광지는 할 일을 펼친 곳에 보여 준다. 보여 줄 것이 없으면 펼치지 않는다
                      const nearest = isFoodPlace(place) ? nearestAttraction(dayPlaces.places, place) : null;
                      const text = isFoodPlace(place)
                        ? nearest && `${nearest.place.place_name} 근처 · ${formatDistance(nearest.distanceM)}`
                        : place.planned_activity;
                      const detail =
                        text || order ? (
                          <>
                            {text ? <p className="trip-stop-text">{text}</p> : null}
                            {order}
                          </>
                        ) : undefined;
                      const toggle = openStops.card(stopKey, day, place.place_id);

                      return isFoodPlace(place) ? (
                        <MealStop
                          key={place.place_id}
                          label={place.category ?? undefined}
                          title={place.place_name}
                          food={place.kind}
                          photo={photoFor(place.place_id)}
                          {...toggle}
                        >
                          {detail}
                        </MealStop>
                      ) : (
                        <PlaceStop
                          key={place.place_id}
                          number={numbers[index]!}
                          title={place.place_name}
                          photo={photoFor(place.place_id)}
                          {...toggle}
                        >
                          {detail}
                        </PlaceStop>
                      );
                    })}
                    <AnchorStop
                      kind={anchors.end}
                      placeName={anchorPlace(draft, anchors.end)?.place_name ?? null}
                      {...openStops.anchor(day, anchorPlace(draft, anchors.end)?.place_id ?? null)}
                    />
                  </ol>
                </TripDaySection>
              );
            })}
          </div>
        </>
      }
      map={
        <GooglePlanMap
          points={mapPoints}
          fallbackQuery={mapFallbackQuery(trip.input.prefecture)}
          routeFitRequestId={mapFitRequestId}
          highlightedPlaceId={openStops.highlightedPlaceId}
        />
      }
    />
  );
}
