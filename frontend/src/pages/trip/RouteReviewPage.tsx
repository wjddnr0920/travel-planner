import { useMemo, type ReactNode } from "react";

import { confirmTripStage } from "../../api";
import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import TripDaySection from "../../components/trip/TripDaySection";
import TripReviewBar, { changedDaysText } from "../../components/trip/TripReviewBar";
import { AnchorStop, MealStop, PlaceStop, dayAnchorKinds } from "../../components/trip/TripStops";
import { formatTime } from "../../lib/tripFormat";
import { mapFallbackQuery, toMapPoint } from "../../lib/tripMap";
import type {
  PlanRoutePoint,
  TripAssignedDailyPlan,
  TripDailyRouteInput,
  TripRoutesResult,
  TripSelectedMeal
} from "../../types";
import type { TripStagePageProps } from "./tripStagePage";

const MEAL_LABELS = { lunch: "점심", dinner: "저녁" } as const;

interface RouteReviewPageProps extends TripStagePageProps {
  routes: TripRoutesResult;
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
              "restaurant"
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

interface DailyRouteProps {
  plan: TripAssignedDailyPlan;
  lastDay: number;
}

// 하루 동선: 출발지 → 방문 순서(사이에 점심·저녁) → 도착지, 동선에서 뺀 관광지와 넣지 못한 식사
function DailyRoute({ plan, lastDay }: DailyRouteProps) {
  const { daily_input: dayInput, optimized_route: route } = plan;
  const anchors = dayAnchorKinds(dayInput.day, lastDay);
  const stopsById = new Map(dayInput.stops.map((stop) => [stop.place_id, stop]));
  const items: ReactNode[] = [];

  const pushMeals = (visitCount: number) => {
    for (const meal of mealsAfter(plan, visitCount)) {
      items.push(
        <MealStop
          key={`meal-${meal.meal_type}`}
          title={`${MEAL_LABELS[meal.meal_type]} ${formatTime(meal.estimated_start_time)}`}
          memo={
            meal.selected
              ? `${meal.selected.restaurant.name} · ${Math.round(meal.selected.distance_m)}m`
              : "추천 식당 없음"
          }
        />
      );
    }
  };

  pushMeals(0);
  route.ordered_place_ids.forEach((placeId, index) => {
    const stop = stopsById.get(placeId)!;
    items.push(<PlaceStop key={placeId} number={index + 1} title={stop.place_name} memo={stop.planned_activity} />);
    pushMeals(index + 1);
  });

  return (
    <>
      <ul className="itinerary-stop-list">
        <AnchorStop kind={anchors.start} placeName={dayInput.start.place_name} />
        {items}
        <AnchorStop kind={anchors.end} placeName={dayInput.end.place_name} />
      </ul>
      {route.excluded_places.map((excluded) => (
        <p key={excluded.place_id} className="trip-day-note">
          동선에서 뺀 곳: {stopsById.get(excluded.place_id)!.place_name} — {excluded.reason}
        </p>
      ))}
      {route.unallocated_meals.map((meal) => (
        <p key={meal.meal_type} className="trip-day-note">
          {MEAL_LABELS[meal.meal_type]}을 넣지 못했어요 — {meal.reason}
        </p>
      ))}
    </>
  );
}

// ② 동선: 일차별 방문 순서와 식당(읽기 전용)과 확정
export default function RouteReviewPage({
  data,
  routes,
  selectedDay,
  onSelectDay,
  mapFitRequestId,
  rail,
  head,
  actionPending,
  runAction
}: RouteReviewPageProps) {
  const { trip } = data;
  const lastDay = data.trip_days.length;
  const mapPoints = useMemo(() => {
    // 동선 결과에는 모든 일차의 입력이 있다
    const dayInput = routes.daily_route_inputs.find((item) => item.day === selectedDay)!;
    const plan = routes.assigned_daily_plans.find((item) => item.daily_input.day === selectedDay);
    return routeMapPoints(dayInput, plan);
  }, [routes, selectedDay]);

  return (
    <PlannerLayout
      rail={rail}
      sidebar={
        <>
          {head}
          {data.status === "review" && trip.stage === "routes" ? (
            <TripReviewBar
              message="동선 계획이 끝났어요. 방문 순서와 식당을 확인한 뒤 시간표를 만들어요."
              notes={[changedDaysText(data.changed_days, "시간표를")]}
            >
              <button
                type="button"
                className="trip-primary-button"
                disabled={actionPending}
                onClick={() => runAction(() => confirmTripStage(trip.id, "routes", trip.revision))}
              >
                이 동선으로 시간표 만들기
              </button>
            </TripReviewBar>
          ) : null}
          <div className="itinerary-stack">
            {routes.daily_route_inputs.map((dayInput) => {
              const plan = routes.assigned_daily_plans.find((item) => item.daily_input.day === dayInput.day);
              const failure = routes.failed_route_days.find((item) => item.day === dayInput.day);

              return (
                <TripDaySection
                  key={dayInput.day}
                  day={dayInput.day}
                  travelDate={dayInput.travel_date}
                  moveOnly={dayInput.move_only}
                  selected={dayInput.day === selectedDay}
                  onSelect={onSelectDay}
                >
                  {failure ? (
                    <p className="trip-day-notice is-error">
                      동선을 만들지 못했어요.
                      <span className="trip-day-notice-reason">{failure.reason}</span>
                    </p>
                  ) : null}
                  {plan ? <DailyRoute plan={plan} lastDay={lastDay} /> : null}
                </TripDaySection>
              );
            })}
          </div>
        </>
      }
      map={
        <GooglePlanMap
          points={mapPoints}
          fallbackQuery={mapFallbackQuery(data.trip.input.prefecture)}
          routeFitRequestId={mapFitRequestId}
          showSearchPanel={false}
          showMapPlaceSearch={false}
        />
      }
    />
  );
}
