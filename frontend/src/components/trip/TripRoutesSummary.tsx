import type { ReactNode } from "react";
import { MapPin, Utensils } from "lucide-react";

import { formatTime, formatTripDate } from "../../lib/tripFormat";
import type { TripAssignedDailyPlan, TripRoutesResult, TripSelectedMeal } from "../../types";

const MEAL_LABELS = { lunch: "점심", dinner: "저녁" } as const;

function MealItem({ meal }: { meal: TripSelectedMeal }) {
  return (
    <li className="trip-summary-item trip-summary-item--meal">
      <strong>
        <Utensils className="trip-timeline-icon" aria-hidden="true" />
        {MEAL_LABELS[meal.meal_type]} {formatTime(meal.estimated_start_time)}
      </strong>
      <span className="trip-summary-subtext">
        {meal.selected
          ? `${meal.selected.restaurant.name} · ${Math.round(meal.selected.distance_m)}m`
          : "추천 식당 없음"}
      </span>
    </li>
  );
}

// 하루 동선: 출발지 → 방문 순서(사이에 점심·저녁) → 도착지, 동선에서 뺀 관광지와 넣지 못한 식사
function DailyRoute({ plan }: { plan: TripAssignedDailyPlan }) {
  const { daily_input: dayInput, optimized_route: route, selected_meals: meals } = plan;
  const stopsById = new Map(dayInput.stops.map((stop) => [stop.place_id, stop]));
  const items: ReactNode[] = [];

  // 식사의 after_visit_count는 식사 전에 방문한 관광지 수라서, 그만큼 방문한 뒤에 식사를 넣는다
  const pushMeals = (visitCount: number) => {
    for (const meal of meals.filter((item) => item.after_visit_count === visitCount)) {
      items.push(<MealItem key={`meal-${meal.meal_type}`} meal={meal} />);
    }
  };

  pushMeals(0);
  route.ordered_place_ids.forEach((placeId, index) => {
    // 방문 순서와 뺀 관광지는 그날 관광지 중에서만 정한다
    const stop = stopsById.get(placeId)!;
    items.push(
      <li key={placeId} className="trip-summary-item">
        <strong>
          <MapPin className="trip-timeline-icon" aria-hidden="true" />
          {index + 1}. {stop.place_name}
        </strong>
        {stop.planned_activity ? <span className="trip-summary-subtext">{stop.planned_activity}</span> : null}
      </li>
    );
    pushMeals(index + 1);
  });

  return (
    <>
      <ul className="trip-summary-list">
        <li className="trip-summary-item trip-summary-item--endpoint">출발 · {dayInput.start.place_name}</li>
        {items}
        <li className="trip-summary-item trip-summary-item--endpoint">도착 · {dayInput.end.place_name}</li>
      </ul>
      {route.excluded_places.map((excluded) => (
        <p key={excluded.place_id} className="trip-summary-note">
          동선에서 뺀 곳: {stopsById.get(excluded.place_id)!.place_name} — {excluded.reason}
        </p>
      ))}
      {route.unallocated_meals.map((meal) => (
        <p key={meal.meal_type} className="trip-summary-note">
          {MEAL_LABELS[meal.meal_type]}을 넣지 못했어요 — {meal.reason}
        </p>
      ))}
    </>
  );
}

interface TripRoutesSummaryProps {
  routes: TripRoutesResult;
}

// ② 동선: 일차별 방문 순서와 식당, 동선에서 뺀 관광지(읽기 전용)
export default function TripRoutesSummary({ routes }: TripRoutesSummaryProps) {
  return (
    <ol className="trip-summary-days">
      {routes.daily_route_inputs.map((dayInput) => {
        const plan = routes.assigned_daily_plans.find((item) => item.daily_input.day === dayInput.day);
        const failure = routes.failed_route_days.find((item) => item.day === dayInput.day);

        return (
          <li key={dayInput.day} className="trip-summary-day">
            <p className="trip-summary-day-head">
              <strong>{dayInput.day}일차</strong>
              <span>{formatTripDate(dayInput.travel_date)}</span>
            </p>
            {failure ? (
              <p className="trip-day-notice is-error">
                동선을 만들지 못했어요.
                <span className="trip-day-notice-reason">{failure.reason}</span>
              </p>
            ) : null}
            {dayInput.move_only ? <p className="trip-summary-note">이동만 하는 날이에요.</p> : null}
            {plan ? <DailyRoute plan={plan} /> : null}
          </li>
        );
      })}
    </ol>
  );
}
