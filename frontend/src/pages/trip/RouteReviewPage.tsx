import { useMemo, useState, type ReactNode } from "react";

import { confirmTripStage, saveTripRoutes } from "../../api";
import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import { MealEditControls, MealPlaceChoice, VisitEditControls } from "../../components/trip/RouteEditControls";
import TripAnchorStrip from "../../components/trip/TripAnchorStrip";
import TripDaySection from "../../components/trip/TripDaySection";
import TripReviewBar, { ConflictReviewBar, StickyReviewBar, changedDaysText } from "../../components/trip/TripReviewBar";
import {
  AnchorStop,
  CollectedStop,
  MealStop,
  PlaceStop,
  dayAnchorKinds,
  type CollectedKind
} from "../../components/trip/TripStops";
import {
  AI_CREDITS_EMPTY_NOTICE,
  aiCreditsEmpty,
  confirmUsesCredit,
  lastCreditNotice,
  missedScheduleDays,
  useAiCredits
} from "../../lib/aiCredits";
import {
  MEAL_NEARBY_MAX_M,
  canShiftMeal,
  excludeVisit,
  includeVisit,
  isSameRouteEdits,
  mealOrderErrorDays,
  mealPlaceOptions,
  moveVisit,
  setMealRestaurant,
  setMealSide,
  shiftMeal,
  toRouteEditDays,
  type MealSide
} from "../../lib/routesDraft";
import { hasShownPhoto, mealPlaceIds, type StopPhoto } from "../../lib/placePhotos";
import { MEAL_LABELS, formatDays, formatDistance, formatTime } from "../../lib/tripFormat";
import { mapFallbackQuery, toMapPoint } from "../../lib/tripMap";
import type {
  PlanRoutePoint,
  TripAssignedDailyPlan,
  TripDailyRouteInput,
  TripRoutesResult,
  TripSelectedMeal,
  TripWithRun
} from "../../types";
import type { TripStagePageProps } from "./tripStagePage";
import { useEditDraft } from "./useEditDraft";
import { type OpenStops, useOpenStops } from "./useOpenStops";
import { type RestaurantPickRequest, useRestaurantPicker } from "./useRestaurantPicker";
import { useUnsavedEdits } from "./useUnsavedEdits";

interface RouteReviewPageProps extends TripStagePageProps {
  routes: TripRoutesResult;
  // 저장하지 않은 편집이 있는지 알린다. 페이지를 떠날 때 확인하는 데 쓴다
  onDirtyChange: (dirty: boolean) => void;
  // 고치는 사이 다른 탭에서 동선이 바뀌어 충돌을 알릴 때 부른다
  onEditConflict: () => void;
}

// 식사 전에 방문한 관광지 수(after_visit_count)가 visitCount인 식사. 그만큼 방문한 뒤에 식사를 넣는다
function mealsAfter(plan: TripAssignedDailyPlan, visitCount: number): TripSelectedMeal[] {
  return plan.selected_meals.filter((meal) => meal.after_visit_count === visitCount);
}

// 고른 날의 지도 마커: 출발지 → 방문 순서(사이에 식당) → 도착지. 동선이 실패한 날은 출발지·도착지만 찍는다
function routeMapPoints(dayInput: TripDailyRouteInput, plan: TripAssignedDailyPlan | undefined): PlanRoutePoint[] {
  const points = [toMapPoint(dayInput.start, dayInput.start.place_type)];

  if (plan) {
    const stopsById = new Map(dayInput.stops.map((stop) => [stop.place_id, stop]));
    const pushMeals = (visitCount: number) => {
      for (const meal of mealsAfter(plan, visitCount)) {
        if (meal.selected) {
          const { restaurant } = meal.selected;
          points.push(
            toMapPoint(
              {
                place_id: restaurant.google_place_id,
                place_name: restaurant.name,
                latitude: restaurant.latitude,
                longitude: restaurant.longitude
              },
              "restaurant",
              restaurant.category
            )
          );
        }
      }
    };

    pushMeals(0);
    plan.optimized_route.ordered_place_ids.forEach((placeId, index) => {
      // 방문 순서는 그날 관광지 중에서만 정한다
      points.push(toMapPoint(stopsById.get(placeId)!, "attraction"));
      pushMeals(index + 1);
    });
  }

  points.push(toMapPoint(dayInput.end, dayInput.end.place_type));
  return points;
}

// 식사의 식당 고르기 창 내용: 기준 장소 중심, 그날 날짜와 예상 식사 시각, 같은 여행의 다른 식사에 쓴 식당
function mealPickRequest(
  routes: TripRoutesResult,
  day: number,
  mealType: TripSelectedMeal["meal_type"]
): RestaurantPickRequest {
  const plan = routes.assigned_daily_plans.find((item) => item.daily_input.day === day)!;
  const meal = plan.selected_meals.find((item) => item.meal_type === mealType)!;
  const { start, stops, end } = plan.daily_input;
  const anchor = [start, ...stops, end].find((place) => place.place_id === meal.anchor_place_id)!;
  const mealLabel = MEAL_LABELS[mealType];

  const usedBy = new Map<string, string>();
  for (const otherPlan of routes.assigned_daily_plans) {
    for (const otherMeal of otherPlan.selected_meals) {
      const isTarget = otherPlan.daily_input.day === day && otherMeal.meal_type === mealType;
      if (otherMeal.selected && !isTarget) {
        usedBy.set(
          otherMeal.selected.restaurant.google_place_id,
          `${otherPlan.daily_input.day}일차 ${MEAL_LABELS[otherMeal.meal_type]}`
        );
      }
    }
  }

  return {
    group: "meal",
    title: `${day}일차 ${mealLabel} 식당 고르기`,
    near: anchor.place_name,
    note: (
      <>
        지금 식당 <strong>{meal.selected?.restaurant.name ?? "없음"}</strong>
      </>
    ),
    confirmLabel: `${mealLabel} 식당으로 고르기`,
    mapPickLabel: `${mealLabel} 식당으로 고르기`,
    center: { latitude: anchor.latitude, longitude: anchor.longitude },
    travelDate: plan.daily_input.travel_date,
    meal: { start: meal.estimated_start_time, minutes: meal.duration_minutes },
    currentRestaurant: meal.selected?.restaurant ?? null,
    usedBy
  };
}

// 하루 동선의 편집 동작. 고칠 수 없는 날(실행 중, 이동만 하는 날 등)은 넘기지 않는다
interface DailyRouteEdits {
  disabled: boolean;
  onMoveVisit: (index: number, delta: -1 | 1) => void;
  onExcludeVisit: (placeId: string) => void;
  onIncludeVisit: (placeId: string) => void;
  onMoveMeal: (mealType: TripSelectedMeal["meal_type"], delta: -1 | 1) => void;
  // 어디서 먹을까요: 식사 자리 앞이나 뒤 장소를 기준 장소로 고른다
  onChooseMealSide: (mealType: TripSelectedMeal["meal_type"], side: MealSide) => void;
  onPickRestaurant: (mealType: TripSelectedMeal["meal_type"]) => void;
}

interface DailyRouteProps {
  plan: TripAssignedDailyPlan;
  lastDay: number;
  edits: DailyRouteEdits | null;
  openStops: OpenStops;
  // 장소 문서의 장소 종류(동선에서 뺀 곳의 그림). 장소 문서에서 뺀 장소는 없다
  placeKinds: Map<string, CollectedKind>;
  photoFor: (placeId: string) => StopPhoto;
}

// 하루 동선: 출발지 → 방문 순서(사이에 점심·저녁) → 도착지, 동선에서 뺀 곳과 넣지 못한 식사
function DailyRoute({ plan, lastDay, edits, openStops, placeKinds, photoFor }: DailyRouteProps) {
  const { daily_input: dayInput, optimized_route: route } = plan;
  const anchors = dayAnchorKinds(dayInput.day, lastDay);
  const places = new Map([dayInput.start, ...dayInput.stops, dayInput.end].map((place) => [place.place_id, place]));
  const stopsById = new Map(dayInput.stops.map((stop) => [stop.place_id, stop]));
  const items: ReactNode[] = [];

  const pushMeals = (visitCount: number) => {
    for (const meal of mealsAfter(plan, visitCount)) {
      const anchorName = places.get(meal.anchor_place_id)!.place_name;
      const mealLabel = MEAL_LABELS[meal.meal_type];
      const stopKey = `${dayInput.day}:${meal.meal_type}`;
      const placeOptions = edits ? mealPlaceOptions(plan, meal) : null;
      // 고른 식당 안내가 생기기 전에 저장한 동선은 식사에 released_pin_note 칸이 없어, 없는 값도 함께 거른다
      const notes = [
        meal.selected && meal.selected.distance_m > MEAL_NEARBY_MAX_M
          ? `식당이 ${anchorName}에서 ${formatDistance(meal.selected.distance_m)} 떨어져 있어요.`
          : null,
        meal.released_pin_note
      ].filter((note): note is string => note != null);

      items.push(
        <MealStop
          key={`meal-${meal.meal_type}`}
          label={`${mealLabel} · ${formatTime(meal.estimated_start_time)}쯤`}
          title={meal.selected?.restaurant.name ?? "추천 식당 없음"}
          unset={meal.selected === null}
          badge={meal.pinned ? "고른 식당" : undefined}
          photo={meal.selected ? photoFor(meal.selected.restaurant.google_place_id) : undefined}
          notes={
            notes.length > 0
              ? notes.map((note) => (
                  <p key={note} className="trip-meal-note">
                    {note}
                  </p>
                ))
              : undefined
          }
          {...openStops.card(stopKey, dayInput.day, meal.selected?.restaurant.google_place_id ?? null)}
        >
          {/* 고칠 수 있으면 식사 자리 앞뒤 장소 중 어디서 먹을지 고르고, 아니면 기준 장소를 한 줄로 보여 준다.
              관광지를 모두 뺀 날처럼 앞뒤가 같은 장소(숙소→숙소)면 고를 것이 없어 한 줄로 둔다 */}
          {edits && placeOptions && placeOptions[0].place.place_id !== placeOptions[1].place.place_id ? (
            <MealPlaceChoice
              options={placeOptions}
              disabled={edits.disabled}
              onChoose={(side) => edits.onChooseMealSide(meal.meal_type, side)}
            />
          ) : (
            <p className="trip-stop-text">
              {meal.selected
                ? `${anchorName} 근처 · ${formatDistance(meal.selected.distance_m)}`
                : `${anchorName} 주변에서 먹어요.`}
            </p>
          )}
          {edits ? (
            <MealEditControls
              mealLabel={mealLabel}
              hasRestaurant={meal.selected !== null}
              canMoveUp={canShiftMeal(plan, meal, -1)}
              canMoveDown={canShiftMeal(plan, meal, 1)}
              disabled={edits.disabled}
              onMoveUp={() => edits.onMoveMeal(meal.meal_type, -1)}
              onMoveDown={() => edits.onMoveMeal(meal.meal_type, 1)}
              onPickRestaurant={() => edits.onPickRestaurant(meal.meal_type)}
            />
          ) : null}
        </MealStop>
      );
    }
  };

  pushMeals(0);
  route.ordered_place_ids.forEach((placeId, index) => {
    const stop = stopsById.get(placeId)!;
    const stopKey = `${dayInput.day}:${placeId}`;
    items.push(
      <PlaceStop
        key={placeId}
        number={index + 1}
        title={stop.place_name}
        photo={photoFor(placeId)}
        {...openStops.card(stopKey, dayInput.day, placeId)}
      >
        {stop.planned_activity || edits ? (
          <>
            {stop.planned_activity ? <p className="trip-stop-text">{stop.planned_activity}</p> : null}
            {edits ? (
              <VisitEditControls
                placeName={stop.place_name}
                canMoveUp={index > 0}
                canMoveDown={index < route.ordered_place_ids.length - 1}
                disabled={edits.disabled}
                onMoveUp={() => edits.onMoveVisit(index, -1)}
                onMoveDown={() => edits.onMoveVisit(index, 1)}
                onExclude={() => edits.onExcludeVisit(placeId)}
              />
            ) : null}
          </>
        ) : null}
      </PlaceStop>
    );
    pushMeals(index + 1);
  });

  return (
    <>
      <ol className="trip-stop-list">
        <AnchorStop
          kind={anchors.start}
          placeName={dayInput.start.place_name}
          {...openStops.anchor(dayInput.day, dayInput.start.place_id)}
        />
        {items}
        <AnchorStop
          kind={anchors.end}
          placeName={dayInput.end.place_name}
          {...openStops.anchor(dayInput.day, dayInput.end.place_id)}
        />
      </ol>
      {route.excluded_places.length > 0 ? (
        <section className="trip-excluded" aria-label="동선에서 뺀 곳">
          <p className="trip-excluded-head">동선에서 뺀 곳</p>
          <ul className="trip-excluded-list">
            {route.excluded_places.map((excluded) => (
              <CollectedStop
                key={excluded.place_id}
                // 동선을 만든 뒤 장소 페이지에서 뺀 장소는 장소 문서에 없어 관광지 그림을 쓴다
                kind={placeKinds.get(excluded.place_id) ?? "attraction"}
                title={stopsById.get(excluded.place_id)!.place_name}
                subtitle={excluded.reason}
                photo={photoFor(excluded.place_id)}
                action={
                  edits ? (
                    <button
                      type="button"
                      className="trip-place-move"
                      disabled={edits.disabled}
                      onClick={() => edits.onIncludeVisit(excluded.place_id)}
                    >
                      다시 넣기
                    </button>
                  ) : undefined
                }
              />
            ))}
          </ul>
        </section>
      ) : null}
      {route.unallocated_meals.map((meal) => (
        <p key={meal.meal_type} className="trip-day-note">
          {MEAL_LABELS[meal.meal_type]}을 넣지 못했어요 — {meal.reason}
        </p>
      ))}
    </>
  );
}

// ② 동선: 일차별 방문 순서와 식사 위치를 고치고 저장·확정한다. 편집은 화면의 편집본에만 반영하고 [저장]이나 확정할 때 저장한다
export default function RouteReviewPage({
  data,
  routes,
  selectedDay,
  onSelectDay,
  mapFitRequestId,
  rail,
  head,
  actionPending,
  actionError,
  runAction,
  photoFor,
  savedIds,
  onDirtyChange,
  onEditConflict
}: RouteReviewPageProps) {
  const { trip } = data;
  // 편집본. 고치는 사이 다른 탭에서 여행이 바뀌면 conflict(저장 대신 알림)
  const { draft, setDraft, conflict, ownSave } = useEditDraft(routes, isSameRouteEdits, onEditConflict);
  // [이 날 다시 최적화]로 시작한 실행과 그날. 성공으로 끝나면 맨 위로 올라간 사이드바를 그날로 다시 내린다
  const [reoptimized, setReoptimized] = useState<{ runId: string; day: number } | null>(null);
  const credits = useAiCredits();

  // 동선 결과에는 모든 일차의 입력이 있다
  const lastDay = draft.daily_route_inputs.length;
  const dirty = !isSameRouteEdits(draft, routes);
  // 이 날들의 시간표를 만들 때 AI 플래닝 횟수를 쓰는지
  const scheduleUsesCredit = (days: number[] | null) =>
    confirmUsesCredit(
      credits,
      dirty,
      days,
      trip.schedule?.failed_schedule_days.map((item) => item.day) ?? [],
      missedScheduleDays(trip)
    );
  // 동선이 있으면 장소 문서도 있다. 동선에서 뺀 곳의 종류 그림에 쓴다(두 일정 모두 식당·카페·바가 있을 수 있다)
  const placeKinds = useMemo(
    () =>
      new Map(data.trip.places!.days.flatMap((day) => day.places.map((place) => [place.place_id, place.kind] as const))),
    [data]
  );
  // 실행 중이거나, 장소를 고쳐 아직 동선을 다시 만들지 않았으면(문서 단계가 장소) 고칠 수 없다(서버도 거절한다)
  const canEdit = data.status !== "running" && trip.stage !== "places";
  const orderErrorDays = mealOrderErrorDays(draft);
  const orderError =
    orderErrorDays.length > 0 ? `${formatDays(orderErrorDays)}는 점심이 저녁보다 뒤에 있어요. 식사 위치를 바꿔 주세요.` : null;

  useUnsavedEdits(dirty, onDirtyChange);

  const restaurantPicker = useRestaurantPicker(savedIds);
  const openStops = useOpenStops(selectedDay, onSelectDay);

  const mapPoints = useMemo(() => {
    const dayInput = draft.daily_route_inputs.find((item) => item.day === selectedDay)!;
    const plan = draft.assigned_daily_plans.find((item) => item.daily_input.day === selectedDay);
    return routeMapPoints(dayInput, plan);
  }, [draft, selectedDay]);

  async function save(): Promise<TripWithRun | null> {
    const result = await ownSave(() => runAction(() => saveTripRoutes(trip.id, trip.revision, toRouteEditDays(draft))));
    if (result) {
      // 서버가 다시 잰 거리와 뺀 관광지 이유로 편집본을 맞춘다. 동선을 저장한 응답에는 동선이 있다
      setDraft(result.trip.routes!);
    }
    return result;
  }

  // 저장하지 않은 편집이 있으면 먼저 저장하고, 그 동선으로 시간표를 만든다
  async function saveAndConfirm() {
    let revision = trip.revision;
    if (dirty) {
      const saved = await save();
      if (!saved) {
        return;
      }
      revision = saved.trip.revision;
    }
    await runAction(() => confirmTripStage(trip.id, "routes", revision));
  }

  // 그날 동선을 B로 다시 만든다(실패한 날 다시 만들기와 같은 확정). AI를 부르므로 확인을 받는다.
  // 하루만 다시 짜도 AI 플래닝 1회를 써서, 횟수를 세는 계정에는 함께 알린다
  async function reoptimizeDay(day: number) {
    const question = [
      `${day}일차 동선을 AI가 다시 짜요. 관람 시간과 동선을 다시 계산해 1~3분쯤 걸려요.`,
      "이 날 손으로 고친 순서와 식사 위치는 사라지고, 고른 식당은 조건이 맞으면 그대로 둬요."
    ];
    if (credits !== null && !credits.unlimited) {
      // 시간표는 이 날과 이미 바뀐 날을 함께 만든다. 거기에 횟수를 쓰지 않으면 마지막 1회여도 시간표를 만들 수 있다
      const scheduleDays = data.changed_days && [...data.changed_days, day];
      const lastCredit = scheduleUsesCredit(scheduleDays) ? lastCreditNotice(credits, "시간표는") : null;
      question.push(lastCredit ?? "AI 플래닝 1회를 써요.");
    }
    question.push("다시 최적화할까요?");
    if (!window.confirm(question.join("\n"))) {
      return;
    }
    const result = await runAction(() => confirmTripStage(trip.id, "places", trip.revision, [day]));
    if (result) {
      // 날짜를 골라 확정하면 늘 실행을 시작한다
      setReoptimized({ runId: result.run!.id, day });
    }
  }

  // 다시 최적화를 마친 날. 다른 실행을 시작하면(실패해 다시 시도한 실행도) 없다
  const returnDay =
    reoptimized !== null && data.run?.id === reoptimized.runId && data.run.status === "succeeded" ? reoptimized.day : null;
  // 확정 막대는 저장할 편집이 있거나 동선 확인을 기다릴 때만 보여 준다
  const showBar = canEdit && (dirty || (data.status === "review" && trip.stage === "routes"));
  // AI 플래닝 횟수를 다 썼으면 횟수를 쓰는 시간표 만들기·다시 최적화를 흐리게 둔다.
  // 다시 최적화하는 날은 동선이 있는 날이라(실패한 날이 아니다) 늘 횟수를 쓴다
  const creditsEmpty = aiCreditsEmpty(credits);
  const confirmLocked = creditsEmpty && scheduleUsesCredit(data.changed_days);
  // 횟수를 다 써서 거절됐는데 막대 둘째 줄에 같은 안내가 보이면 이유를 또 보여 주지 않는다
  const shownActionError =
    showBar && confirmLocked && actionError === AI_CREDITS_EMPTY_NOTICE ? null : actionError;
  const reviewMessage = dirty
    ? "저장하지 않은 편집이 있어요."
    : trip.schedule
      ? "저장한 동선으로 시간표를 다시 만들어요."
      : "동선 계획이 끝났어요. 방문 순서와 식당을 확인한 뒤 시간표를 만들어요.";

  return (
    <PlannerLayout
      rail={rail}
      sidebar={
        <>
          {head}
          <StickyReviewBar errors={[canEdit ? orderError : null, shownActionError]}>
            {showBar ? (
              conflict ? (
                <ConflictReviewBar pending={actionPending} onReload={() => setDraft(routes)} onOverwrite={() => void save()} />
              ) : (
                <TripReviewBar
                  message={reviewMessage}
                  notes={
                    confirmLocked
                      ? [AI_CREDITS_EMPTY_NOTICE]
                      : dirty
                        ? [
                            trip.schedule ? "저장하면 시간표를 다시 확정해야 해요. 확정할 때 바뀐 날만 다시 만들어요." : null,
                            "다시 최적화는 저장한 뒤에 할 수 있어요."
                          ]
                        : [changedDaysText(data.changed_days, "시간표를")]
                  }
                >
                  {dirty ? (
                    <button
                      type="button"
                      className="trip-secondary-button"
                      disabled={actionPending || orderError !== null}
                      onClick={save}
                    >
                      저장
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={`trip-primary-button ${confirmLocked ? "is-locked" : ""}`.trim()}
                    disabled={actionPending || orderError !== null || confirmLocked}
                    onClick={saveAndConfirm}
                  >
                    이 동선으로 시간표 만들기
                  </button>
                </TripReviewBar>
              )
            ) : null}
          </StickyReviewBar>
          {trip.stage === "places" ? (
            <p className="trip-day-notice">장소를 고친 뒤라 지금은 동선을 고칠 수 없어요. 장소 페이지에서 동선을 다시 만들어 주세요.</p>
          ) : null}
          {/* 동선이 있으면 장소 문서도 있다 */}
          <TripAnchorStrip label="숙소와 공항" places={trip.places!} />
          <div className="itinerary-stack">
            {draft.daily_route_inputs.map((dayInput) => {
              const day = dayInput.day;
              const plan = draft.assigned_daily_plans.find((item) => item.daily_input.day === day);
              const failure = draft.failed_route_days.find((item) => item.day === day);
              const editable = canEdit && plan !== undefined && !dayInput.move_only;

              return (
                <TripDaySection
                  key={day}
                  day={day}
                  travelDate={dayInput.travel_date}
                  badge={!dirty && data.changed_days?.includes(day) ? "다시 만들 날" : undefined}
                  actions={
                    editable ? (
                      <button
                        type="button"
                        className="trip-day-reoptimize-button"
                        disabled={actionPending || dirty || creditsEmpty}
                        onClick={() => reoptimizeDay(day)}
                      >
                        이 날 다시 최적화
                      </button>
                    ) : undefined
                  }
                  moveOnly={dayInput.move_only}
                  photoCredit={
                    plan !== undefined &&
                    hasShownPhoto(photoFor, [
                      ...plan.daily_input.stops.map((stop) => stop.place_id),
                      ...mealPlaceIds(plan.selected_meals)
                    ])
                  }
                  selected={day === selectedDay}
                  onSelect={onSelectDay}
                  returnHere={day === returnDay}
                >
                  {failure ? (
                    <p className="trip-day-notice is-error">
                      동선을 만들지 못했어요.
                      <span className="trip-day-notice-reason">{failure.reason}</span>
                    </p>
                  ) : null}
                  {plan ? (
                    <DailyRoute
                      plan={plan}
                      lastDay={lastDay}
                      openStops={openStops}
                      placeKinds={placeKinds}
                      photoFor={photoFor}
                      edits={
                        editable
                          ? {
                              disabled: actionPending,
                              onMoveVisit: (index, delta) => setDraft(moveVisit(draft, day, index, delta)),
                              onExcludeVisit: (placeId) => setDraft(excludeVisit(draft, day, placeId)),
                              onIncludeVisit: (placeId) => setDraft(includeVisit(draft, day, placeId)),
                              onMoveMeal: (mealType, delta) => setDraft(shiftMeal(draft, day, mealType, delta)),
                              onChooseMealSide: (mealType, side) => setDraft(setMealSide(draft, day, mealType, side)),
                              // 지도에 그날 동선과 후보 식당을 함께 보여 준다. 지도는 식당 고르기 창이 반경 원에 맞추므로
                              // 날만 바꾼다(그날 장소에 맞추는 움직임이 반경 원 맞추기를 덮지 않게)
                              onPickRestaurant: (mealType) => {
                                if (day !== selectedDay) {
                                  onSelectDay(day, false);
                                }
                                restaurantPicker.open(mealPickRequest(draft, day, mealType), (restaurant) => {
                                  setDraft((current) => setMealRestaurant(current, day, mealType, restaurant));
                                  return null;
                                });
                              }
                            }
                          : null
                      }
                    />
                  ) : null}
                </TripDaySection>
              );
            })}
          </div>
        </>
      }
      drawers={restaurantPicker.drawer}
      map={
        <GooglePlanMap
          points={mapPoints}
          fallbackQuery={mapFallbackQuery(data.trip.input.prefecture)}
          routeFitRequestId={mapFitRequestId}
          highlightedPlaceId={openStops.highlightedPlaceId}
          {...restaurantPicker.mapProps}
        />
      }
    />
  );
}
