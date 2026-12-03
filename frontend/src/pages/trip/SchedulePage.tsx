import { useMemo } from "react";
import { Hourglass, MapPin, TrainFront, Utensils } from "lucide-react";
import { useNavigate } from "react-router-dom";

import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import TripDaySection from "../../components/trip/TripDaySection";
import { formatClock, formatDays } from "../../lib/tripFormat";
import { mapFallbackQuery, toMapPoint } from "../../lib/tripMap";
import type {
  PlanRoutePoint,
  TripDailyRoute,
  TripDailyRouteInput,
  TripRoutesResult,
  TripScheduleBlock,
  TripScheduleNotice,
  TripScheduleResult,
  TripSelectedMeal,
  TripWithRun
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

// 앞 단계를 고친 뒤 시간표를 아직 다시 만들지 않았으면, 보이는 시간표가 지금 계획과 다르다는 안내.
// 다시 만드는 중이거나 시간표가 지금 계획과 맞으면 null
function staleScheduleNotice({ trip, status, changed_days }: TripWithRun): string | null {
  if (status === "running") {
    return null;
  }
  if (trip.stage === "places") {
    return "장소를 고친 뒤라 시간표에 아직 반영되지 않았어요. 장소 페이지에서 동선부터 다시 만들어 주세요.";
  }
  // 동선 단계의 changed_days는 시간표가 지금 동선을 반영하지 않는 날이다
  if (trip.stage === "routes" && changed_days?.length) {
    return `${formatDays(changed_days)} 시간표는 지금 동선과 달라요. 동선 페이지에서 시간표를 다시 만들어 주세요.`;
  }
  return null;
}

// 시간표 시각. 그날이 아니면 "다음 날"이나 "전날"을 붙인다(서버 시각은 일본 현지 시각이라 문자열의 날짜가 현지 날짜다).
// 전날은 새벽 출국일에 숙소를 전날 밤에 나서는 경우다
function formatBlockTime(dateTime: string, travelDate: string): string {
  const date = dateTime.slice(0, 10);
  if (date > travelDate) {
    return `다음 날 ${formatClock(dateTime)}`;
  }
  if (date < travelDate) {
    return `전날 ${formatClock(dateTime)}`;
  }
  return formatClock(dateTime);
}

// 블록 아래의 사실 안내. 확인 필요는 앞에 표시를 붙여 실제로 어긋나는 사실과 구분한다
function BlockNotices({ notices }: { notices: TripScheduleNotice[] | undefined }) {
  if (!notices || notices.length === 0) {
    return null;
  }

  return (
    <>
      {notices.map((notice) => (
        <p key={notice.kind} className={`trip-timeline-notice is-${notice.level}`}>
          {notice.level === "check" ? `확인 필요 · ${notice.message}` : notice.message}
        </p>
      ))}
    </>
  );
}

// 그날 실제로 어긋나는 사실(확인 필요 제외)의 수
function countDayNotices(blocks: TripScheduleBlock[]): number {
  return blocks.reduce(
    (count, block) =>
      count + (block.type === "wait" ? 0 : (block.notices ?? []).filter((notice) => notice.level === "notice").length),
    0
  );
}

// mealsWithRestaurant: 그 시간표를 만든 식사 계획에서 식당이 있는 식사 종류.
// 지도에서 직접 지정한 식당은 DB ID가 없어서 식사 블록의 restaurant_id로는 식당 유무를 알 수 없다
function TimelineBlock({
  block,
  travelDate,
  mealsWithRestaurant
}: {
  block: TripScheduleBlock;
  travelDate: string;
  mealsWithRestaurant: Set<TripSelectedMeal["meal_type"]>;
}) {
  const timeRange = `${formatBlockTime(block.start_at, travelDate)}~${formatBlockTime(block.end_at, travelDate)}`;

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
          <BlockNotices notices={block.notices} />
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
          <BlockNotices notices={block.notices} />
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
        <BlockNotices notices={block.notices} />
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
  const navigate = useNavigate();
  const mapPoints = useMemo(() => {
    // 동선 결과에는 모든 일차의 입력이 있다
    const dayInput = routes.daily_route_inputs.find((item) => item.day === selectedDay)!;
    const route = schedule.daily_routes.find((item) => item.day === selectedDay);
    return scheduleMapPoints(dayInput, route);
  }, [routes, schedule, selectedDay]);
  const staleNotice = staleScheduleNotice(data);

  return (
    <PlannerLayout
      rail={rail}
      sidebar={
        <>
          {head}
          {staleNotice ? <p className="trip-day-notice">{staleNotice}</p> : null}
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
              const noticeCount = dailyRoute ? countDayNotices(dailyRoute.daily_schedule) : 0;

              return (
                <TripDaySection
                  key={dayInput.day}
                  day={dayInput.day}
                  travelDate={dayInput.travel_date}
                  badge={noticeCount > 0 ? `안내 ${noticeCount}` : undefined}
                  actions={
                    noticeCount > 0 ? (
                      // 그날을 고른 채 동선 페이지로 가서 순서·식사 위치·식당을 고친다
                      <button
                        type="button"
                        className="trip-place-move"
                        onClick={() => {
                          onSelectDay(dayInput.day);
                          navigate(`/trips/${data.trip.id}/routes`);
                        }}
                      >
                        동선에서 고치기
                      </button>
                    ) : undefined
                  }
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
                          travelDate={dailyRoute.travel_date}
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
