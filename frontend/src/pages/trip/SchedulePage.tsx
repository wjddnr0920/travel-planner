import { useMemo } from "react";
import { Hourglass, MapPin, TrainFront, Utensils } from "lucide-react";

import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import TripDaySection from "../../components/trip/TripDaySection";
import { formatClock } from "../../lib/tripFormat";
import { mapFallbackQuery, toMapPoint } from "../../lib/tripMap";
import type {
  PlanRoutePoint,
  TripDailyRoute,
  TripDailyRouteInput,
  TripRoutesResult,
  TripScheduleBlock,
  TripScheduleResult,
  TripSelectedMeal
} from "../../types";
import type { TripStagePageProps } from "./tripStagePage";

interface SchedulePageProps extends TripStagePageProps {
  routes: TripRoutesResult;
  schedule: TripScheduleResult;
}

// 고른 날의 지도 마커: 시간표의 이동 순서. 기준 장소에서 바로 하는 식사처럼 같은 장소가 이어지면 한 번만 찍는다.
// 시간표가 없는 날(동선·시간표 실패)은 출발지·도착지만 찍는다
function scheduleMapPoints(dayInput: TripDailyRouteInput, route: TripDailyRoute | undefined): PlanRoutePoint[] {
  if (!route) {
    return [toMapPoint(dayInput.start, dayInput.start.place_type), toMapPoint(dayInput.end, dayInput.end.place_type)];
  }

  const places = [route.transit_legs[0].origin.place, ...route.transit_legs.map((leg) => leg.destination.place)];
  const points: PlanRoutePoint[] = [];

  for (const place of places) {
    if (points.length > 0 && points[points.length - 1].placeId === place.place_id) {
      continue;
    }
    points.push(toMapPoint(place, place.place_type));
  }
  return points;
}

// mealsWithRestaurant: 그 시간표를 만든 식사 계획에서 식당이 있는 식사 종류.
// 지도에서 직접 지정한 식당은 DB ID가 없어서 식사 블록의 restaurant_id로는 식당 유무를 알 수 없다
function TimelineBlock({
  block,
  mealsWithRestaurant
}: {
  block: TripScheduleBlock;
  mealsWithRestaurant: Set<TripSelectedMeal["meal_type"]>;
}) {
  const timeRange = `${formatClock(block.start_at)}~${formatClock(block.end_at)}`;

  if (block.type === "move") {
    return (
      <li className="trip-timeline-item trip-timeline-item--move">
        <span className="trip-timeline-time">{timeRange}</span>
        <div className="trip-timeline-body">
          <p className="trip-timeline-title">
            <TrainFront className="trip-timeline-icon" aria-hidden="true" />
            {block.title}
          </p>
          <p className="trip-timeline-meta">
            {block.minutes}분 이동
            {block.is_estimated ? <span className="trip-badge">추정</span> : null}
          </p>
          <p className="trip-timeline-description">{block.description}</p>
        </div>
      </li>
    );
  }

  if (block.type === "wait") {
    return (
      <li className="trip-timeline-item trip-timeline-item--wait">
        <span className="trip-timeline-time">{timeRange}</span>
        <div className="trip-timeline-body">
          <p className="trip-timeline-title">
            <Hourglass className="trip-timeline-icon" aria-hidden="true" />
            {block.title}
          </p>
          <p className="trip-timeline-meta">
            {block.minutes}분 · {block.description}
          </p>
        </div>
      </li>
    );
  }

  if (block.type === "meal") {
    return (
      <li
        className={`trip-timeline-item trip-timeline-item--meal ${
          mealsWithRestaurant.has(block.meal_type) ? "" : "is-unassigned"
        }`.trim()}
      >
        <span className="trip-timeline-time">{timeRange}</span>
        <div className="trip-timeline-body">
          <p className="trip-timeline-title">
            <Utensils className="trip-timeline-icon" aria-hidden="true" />
            {block.title}
          </p>
          <p className="trip-timeline-meta">{block.description}</p>
        </div>
      </li>
    );
  }

  return (
    <li className="trip-timeline-item trip-timeline-item--visit">
      <span className="trip-timeline-time">{timeRange}</span>
      <div className="trip-timeline-body">
        <p className="trip-timeline-title">
          <MapPin className="trip-timeline-icon" aria-hidden="true" />
          {block.title}
        </p>
        <p className="trip-timeline-meta">{block.minutes}분 관람</p>
      </div>
    </li>
  );
}

// ③ 시간표: 일차별 이동·여유 시간·관람·식사 시간표(읽기 전용)
export default function SchedulePage({
  data,
  routes,
  schedule,
  selectedDay,
  onSelectDay,
  mapFitRequestId,
  rail,
  head
}: SchedulePageProps) {
  const mapPoints = useMemo(() => {
    // 동선 결과에는 모든 일차의 입력이 있다
    const dayInput = routes.daily_route_inputs.find((item) => item.day === selectedDay)!;
    const route = schedule.daily_routes.find((item) => item.day === selectedDay);
    return scheduleMapPoints(dayInput, route);
  }, [routes, schedule, selectedDay]);

  return (
    <PlannerLayout
      rail={rail}
      sidebar={
        <>
          {head}
          <div className="itinerary-stack">
            {routes.daily_route_inputs.map((dayInput) => {
              const dailyRoute = schedule.daily_routes.find((route) => route.day === dayInput.day);
              // 시간표가 있는 날만 쓴다. 시간표를 만든 식사 계획에서 식당이 있는 식사 종류
              const mealsWithRestaurant = new Set(
                (dailyRoute?.selected_meals ?? []).filter((meal) => meal.selected).map((meal) => meal.meal_type)
              );
              const failure = [...routes.failed_route_days, ...schedule.failed_schedule_days].find(
                (failedDay) => failedDay.day === dayInput.day
              );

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
                      이 날은 일정을 만들지 못했어요.
                      <span className="trip-day-notice-reason">{failure.reason}</span>
                    </p>
                  ) : null}
                  {dailyRoute ? (
                    <ol className="trip-timeline">
                      {dailyRoute.daily_schedule.map((block, index) => (
                        <TimelineBlock
                          key={`${block.type}-${block.start_at}-${index}`}
                          block={block}
                          mealsWithRestaurant={mealsWithRestaurant}
                        />
                      ))}
                    </ol>
                  ) : null}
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
        />
      }
    />
  );
}
