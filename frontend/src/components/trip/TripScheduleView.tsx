import { useState } from "react";
import { MapPin, TrainFront, Utensils } from "lucide-react";

import GooglePlanMap from "../GooglePlanMap";
import { toMapSearchDestination } from "../../lib/plannerHelpers";
import { formatClock, formatTripDate } from "../../lib/tripFormat";
import type {
  PlanRoutePoint,
  TripDailyRoute,
  TripDocument,
  TripRoutesResult,
  TripScheduleBlock,
  TripScheduleResult
} from "../../types";

// 그날 방문 순서대로 지도에 찍을 장소. 기준 장소에서 바로 하는 식사처럼 같은 장소가 이어지면 한 번만 찍는다
function toMapPoints(route: TripDailyRoute | undefined): PlanRoutePoint[] {
  if (!route) {
    return [];
  }

  const places = [route.transit_legs[0].origin.place, ...route.transit_legs.map((leg) => leg.destination.place)];
  const points: PlanRoutePoint[] = [];

  for (const place of places) {
    if (points.length > 0 && points[points.length - 1].placeId === place.place_id) {
      continue;
    }
    points.push({
      placeId: place.place_id,
      placeName: place.place_name,
      lat: place.latitude,
      lng: place.longitude,
      pointType: place.place_type
    });
  }
  return points;
}

function TimelineBlock({ block }: { block: TripScheduleBlock }) {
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

  if (block.type === "meal") {
    return (
      <li className={`trip-timeline-item trip-timeline-item--meal ${block.restaurant_id ? "" : "is-unassigned"}`.trim()}>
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

interface TripScheduleViewProps {
  trip: TripDocument;
  routes: TripRoutesResult;
  schedule: TripScheduleResult;
}

// ③ 시간표: 일차별 이동·관람·식사 시간표와 지도
export default function TripScheduleView({ trip, routes, schedule }: TripScheduleViewProps) {
  const [selectedDay, setSelectedDay] = useState(1);
  const days = routes.daily_route_inputs;
  const dayInput = days.find((day) => day.day === selectedDay);
  const dailyRoute = schedule.daily_routes.find((route) => route.day === selectedDay);
  const failure = [...routes.failed_route_days, ...schedule.failed_schedule_days].find(
    (failedDay) => failedDay.day === selectedDay
  );

  return (
    <div className="trip-result-layout">
      <section className="trip-result-panel">
        <div className="trip-day-tabs" role="tablist" aria-label="일차 선택">
          {days.map((day) => (
            <button
              key={day.day}
              type="button"
              role="tab"
              aria-selected={day.day === selectedDay}
              className={`trip-day-tab ${day.day === selectedDay ? "active" : ""}`.trim()}
              onClick={() => setSelectedDay(day.day)}
            >
              <strong>{day.day}일차</strong>
              <span>{formatTripDate(day.travel_date)}</span>
            </button>
          ))}
        </div>

        {failure ? (
          <p className="trip-day-notice is-error">
            이 날은 일정을 만들지 못했어요.
            <span className="trip-day-notice-reason">{failure.reason}</span>
          </p>
        ) : null}
        {dayInput?.move_only ? (
          <p className="trip-day-notice">
            이동만 하는 날이에요. 관광과 식사 없이 {selectedDay === 1 ? "공항에서 숙소로" : "숙소에서 공항으로"} 이동만 해요.
          </p>
        ) : null}
        {dailyRoute ? (
          <ol className="trip-timeline">
            {dailyRoute.daily_schedule.map((block, index) => (
              <TimelineBlock key={`${block.type}-${block.start_at}-${index}`} block={block} />
            ))}
          </ol>
        ) : null}
      </section>

      <section className="trip-result-map map-stage">
        <GooglePlanMap
          points={toMapPoints(dailyRoute)}
          fallbackQuery={`일본 ${toMapSearchDestination(trip.input.prefecture)}`}
          routeFitRequestId={selectedDay}
          showSearchPanel={false}
          showMapPlaceSearch={false}
        />
      </section>
    </div>
  );
}
