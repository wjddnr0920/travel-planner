import { useMemo, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { startSchedule } from "../../api";
import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import { AllDaysButton, DayLegend } from "../../components/trip/MapAllDaysControls";
import TripDaySection from "../../components/trip/TripDaySection";
import TripInfoStrip from "../../components/trip/TripInfoStrip";
import { StickyReviewBar } from "../../components/trip/TripReviewBar";
import { FailedDaysRetry } from "../../components/trip/TripRunStatus";
import { AnchorStop, MealStop, PlaceStop, StopGap, dayAnchorKinds } from "../../components/trip/TripStops";
import { failedDaysNotice } from "../../lib/aiCredits";
import { dayColor } from "../../lib/dayColors";
import { isMeal } from "../../lib/itinerary";
import { hasShownPhoto, type StopPhoto } from "../../lib/placePhotos";
import { haversineDistanceMeters } from "../../lib/plannerHelpers";
import { AIRPORT_DEADLINE_GRACE_MINUTES, airportDeadlineNotice, missedAirportDeadline } from "../../lib/scheduleNotices";
import { MEAL_LABELS, formatClock, formatDays, formatDistance, formatFare, minutesBetween } from "../../lib/tripFormat";
import { mapFallbackQuery, toMapPoint } from "../../lib/tripMap";
import { periodOf } from "../../lib/tripPeriod";
import type {
  PlanRoutePoint,
  TripDailyRoute,
  TripItinerary,
  TripRoutePlace,
  TripRouteVisit,
  TripScheduleBlock,
  TripScheduleNotice,
  TripScheduleResult
} from "../../types";
import { allDaysLegend, allDaysPointOrder, planMapPoints } from "./planView";
import type { TripStagePageProps } from "./tripStagePage";
import { type OpenStops, useOpenStops } from "./useOpenStops";

interface SchedulePageProps extends TripStagePageProps {
  schedule: TripScheduleResult;
}

// 시간표의 이동 순서대로 본 출발지, 들른 곳과 식사, 도착지
function routeVisits({ transit_legs: legs }: TripDailyRoute): TripRouteVisit[] {
  return [legs[0].origin, ...legs.map((leg) => leg.destination)];
}

// 추천 식당이 없어 앞 장소 주변에서 먹는 식사인지
function isMealWithoutRestaurant({ activity_type: type, place }: TripRouteVisit): boolean {
  return type === "meal" && place.place_type !== "restaurant";
}

// 들르는 카페·바의 이름표와 지도 그림. 지도·검색으로 고른 곳은 음식 종류를 몰라 카페·바로 적는다
function foodCategory({ food_kind: kind, category }: TripRouteVisit): string {
  return category ?? (kind === "cafe" ? "카페" : "바");
}

// 고른 날의 지도 마커: 시간표의 이동 순서. 앞 장소 주변에서 하는 식사처럼 같은 장소가 이어지면 한 번만 찍는다.
// 식당·카페·바는 음식 그림으로 찍는다. 시간표가 없는 날은 일정의 순서로 찍는다
function scheduleMapPoints(itinerary: TripItinerary, day: number, route: TripDailyRoute | undefined): PlanRoutePoint[] {
  if (!route) {
    return planMapPoints(itinerary, day);
  }
  const visits = routeVisits(route);
  return visits
    .filter((visit, index) => index === 0 || visits[index - 1].place.place_id !== visit.place.place_id)
    .map((visit) =>
      visit.food_kind
        ? toMapPoint(visit.place, "restaurant", foodCategory(visit))
        : toMapPoint(visit.place, visit.place.place_type, visit.category)
    );
}

// 전체 일정 보기의 지도 마커: 날마다 위의 마커에 일차를 붙이고, 숙소·공항은 한 번씩 찍는다
function scheduleAllDaysMapPoints(itinerary: TripItinerary, schedule: TripScheduleResult): PlanRoutePoint[] {
  const dayPoints: PlanRoutePoint[] = [];
  const anchors: PlanRoutePoint[] = [];
  itinerary.days.forEach((_, index) => {
    const day = index + 1;
    for (const point of scheduleMapPoints(itinerary, day, schedule.daily_routes.find((item) => item.day === day))) {
      if (point.pointType === "hotel" || point.pointType === "airport") {
        anchors.push(point);
      } else {
        dayPoints.push({ ...point, day });
      }
    }
  });
  return allDaysPointOrder(dayPoints, anchors);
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

// 블록에 붙는 사실 안내. 확인 필요는 앞에 표시를 붙여 실제로 어긋나는 사실과 구분한다.
// 공항 도착 마감 안내는 그날 맨 위나 도착 카드 아래에 따로 보여 주므로 빼고, 남는 안내가 없으면 아무것도 그리지 않는다
function noticeLines(notices: TripScheduleNotice[]): ReactNode {
  const lines = notices.filter((notice) => notice.kind !== "airport_deadline");
  if (lines.length === 0) {
    return undefined;
  }
  return lines.map((notice) => (
    <p key={notice.kind} className={`trip-stop-notice is-${notice.level}`}>
      {notice.level === "check" ? `확인 필요 · ${notice.message}` : notice.message}
    </p>
  ));
}

// 그날 실제로 어긋나는 사실의 수. 확인 필요와, 따로 보여 주는 공항 도착 마감은 세지 않는다
function countDayNotices(blocks: TripScheduleBlock[]): number {
  return blocks.reduce(
    (count, block) =>
      count +
      (block.type === "wait"
        ? 0
        : block.notices.filter((notice) => notice.level === "notice" && notice.kind !== "airport_deadline").length),
    0
  );
}

// 도착 카드 아래에 붙이는 가벼운 안내. 일정은 그대로 두고 알리기만 한다.
// 출국일은 공항 도착 마감보다 30분까지 늦을 때다(그보다 늦으면 그날 맨 위에 따로 알린다).
// 다른 날은 하루 끝 시각보다 늦게 끝날 때다. 하루 끝은 넘겨도 되는 권장 시각이다. 장소 없이 이동만 하는 날은 알리지 않는다.
// 시간표를 만든 뒤 여행 시각을 고쳤을 수 있어 시간표를 만들 때의 시각과 비교한다
function arrivalNote(
  { source: { end_by: endBy }, daily_schedule: blocks }: TripDailyRoute,
  moveOnly: boolean,
  lastDay: boolean
): string | undefined {
  if (lastDay) {
    const notice = airportDeadlineNotice(blocks);
    return notice && notice.over_minutes! <= AIRPORT_DEADLINE_GRACE_MINUTES
      ? `공항 도착 마감 ${formatClock(endBy)}보다 ${notice.over_minutes}분 늦게 도착해요`
      : undefined;
  }
  if (moveOnly || blocks.length === 0) {
    return undefined;
  }
  const late = minutesBetween(endBy, blocks[blocks.length - 1].end_at);
  return late > 0 ? `하루 끝 ${formatClock(endBy)}보다 ${late}분 늦게 끝나요` : undefined;
}

// 시간표 블록과 그 블록에서 들른 곳(이동·여유 시간은 null), 관광지의 순서 번호(지도 마커와 같다, 다른 블록은 null).
// 들른 곳마다 관람·식사 블록이 순서대로 하나씩 있다
function blockViews({ daily_schedule: blocks, transit_legs: legs }: TripDailyRoute) {
  let stayCount = 0;
  let attractionCount = 0;
  return blocks.map((block) => {
    const visit = block.type === "visit" || block.type === "meal" ? legs[stayCount++].destination : null;
    const number = block.type === "visit" && visit!.food_kind === null ? ++attractionCount : null;
    return { block, visit, number };
  });
}

// 식당이 앞뒤 장소 중 어디에서 얼마나 떨어져 있는지(예: "구시다 신사 근처 · 320m")
function mealNearText({ place, anchor_place_id: anchorId }: TripRouteVisit, placesById: Map<string, TripRoutePlace>): string {
  const anchor = placesById.get(anchorId!)!;
  const distance = haversineDistanceMeters(anchor.latitude, anchor.longitude, place.latitude, place.longitude);
  return `${anchor.place_name} 근처 · ${formatDistance(distance)}`;
}

interface DayScheduleProps {
  dailyRoute: TripDailyRoute;
  lastDay: number;
  openStops: OpenStops;
  // 관광지에서 할 일(장소 ID별). 시간표를 만든 뒤 고쳤을 수 있어 지금 일정에서 읽는다
  activities: ReadonlyMap<string, string>;
  photoFor: (placeId: string) => StopPhoto;
  // 도착 카드 아래에 붙이는 가벼운 안내(하루 끝, 출국일 공항 도착 마감 30분까지)
  endNote?: string;
}

// 하루 시간표에서 들르는 곳과 식당의 장소 ID(순서대로). 사진 출처와 구글맵 목록 링크에 쓴다
function scheduleDayPlaceIds(dailyRoute: TripDailyRoute): string[] {
  return routeVisits(dailyRoute)
    .filter((visit) => visit.activity_type === "visit" || (visit.activity_type === "meal" && !isMealWithoutRestaurant(visit)))
    .map((visit) => visit.place.place_id);
}

// 하루 시간표: 출발지 → 이동·여유 시간·관람·식사 → 도착지.
// 관광지와 식사는 일정과 같은 블록에 시각을 붙이고, 이동과 여유 시간은 블록 사이 한 줄로 보여 준다.
// 카페·바는 관광지처럼 들르지만, 식사처럼 시각과 머무는 시간만 보여 준다
function DaySchedule({ dailyRoute, lastDay, openStops, activities, photoFor, endNote }: DayScheduleProps) {
  const { day, travel_date: travelDate, daily_schedule: blocks } = dailyRoute;
  const anchors = dayAnchorKinds(day, lastDay);
  const places = routeVisits(dailyRoute).map((visit) => visit.place);
  const placesById = new Map(places.map((place) => [place.place_id, place]));
  const clock = (dateTime: string) => formatBlockTime(dateTime, travelDate);

  return (
    <ol className="trip-stop-list">
      <AnchorStop
        kind={anchors.start}
        placeName={places[0].place_name}
        time={blocks.length > 0 ? `${clock(blocks[0].start_at)} 출발` : undefined}
        {...openStops.anchor(day, places[0].place_id)}
      />
      {blockViews(dailyRoute).map(({ block, visit, number }, index) => {
        if (block.type === "move") {
          // 추정 이동은 조회 과정을 적은 긴 설명 대신 추정 표시·안내·길찾기만 보여 준다.
          // 대중교통이 없는 구간은 택시 시간이면 택시 그림을, 그 시간도 몰라 추정했으면 추정 이동처럼 보여 준다
          return (
            <StopGap
              key={`move-${index}`}
              kind={block.no_transit && !block.is_estimated ? "taxi" : "move"}
              lead={`${block.minutes}분 이동`}
              badge={block.is_estimated ? "추정" : undefined}
              text={block.is_estimated ? undefined : block.description}
              fare={block.fare_yen != null ? formatFare(block.fare_yen) : undefined}
              directions={{ url: block.directions_url, label: `${block.title} Google 지도 길찾기(새 탭)` }}
            >
              {noticeLines(block.notices)}
            </StopGap>
          );
        }

        if (block.type === "wait") {
          return <StopGap key={`wait-${index}`} kind="wait" lead={`여유 시간 ${block.minutes}분`} text={block.description} />;
        }

        const range = `${clock(block.start_at)}~${clock(block.end_at)}`;

        if (block.type === "meal") {
          const stopKey = `${day}:${block.meal_type}`;
          const unset = isMealWithoutRestaurant(visit!);
          const placeId = unset ? null : block.place_id;
          return (
            <MealStop
              key={stopKey}
              label={MEAL_LABELS[block.meal_type]}
              title={unset ? "추천 식당 없음" : block.title}
              unset={unset}
              time={{ range, length: `${block.minutes}분` }}
              notes={noticeLines(block.notices)}
              photo={placeId === null ? undefined : photoFor(placeId)}
              {...openStops.card(stopKey, day, placeId)}
            >
              <p className="trip-stop-text">
                {unset
                  ? `${block.title} 주변에서 ${MEAL_LABELS[block.meal_type]} 식사`
                  : mealNearText(visit!, placesById)}
              </p>
            </MealStop>
          );
        }

        const stopKey = `${day}:${block.place_id}`;
        if (visit!.food_kind) {
          return (
            <MealStop
              key={stopKey}
              food={visit!.food_kind}
              label={foodCategory(visit!)}
              title={block.title}
              time={{ range, length: `${block.minutes}분` }}
              notes={noticeLines(block.notices)}
              photo={photoFor(block.place_id)}
              {...openStops.card(stopKey, day, block.place_id)}
            />
          );
        }
        const activity = activities.get(block.place_id) ?? visit!.place.planned_activity;
        return (
          <PlaceStop
            key={stopKey}
            number={number!}
            title={block.title}
            time={{ range, length: `${block.minutes}분 관람` }}
            notes={noticeLines(block.notices)}
            photo={photoFor(block.place_id)}
            {...openStops.card(stopKey, day, block.place_id)}
          >
            {activity ? <p className="trip-stop-text">{activity}</p> : null}
          </PlaceStop>
        );
      })}
      <AnchorStop
        kind={anchors.end}
        placeName={places[places.length - 1].place_name}
        time={blocks.length > 0 ? `${clock(blocks[blocks.length - 1].end_at)} 도착` : undefined}
        note={endNote}
        {...openStops.anchor(day, places[places.length - 1].place_id)}
      />
    </ol>
  );
}

// ② 시간표: 일차별 이동·여유 시간·관람·식사 시간표(읽기 전용)
export default function SchedulePage({
  data,
  schedule,
  selectedDay,
  onSelectDay,
  mapFitRequestId,
  allDays,
  onToggleAllDays,
  rail,
  head,
  actionPending,
  actionError,
  runAction,
  photoFor
}: SchedulePageProps) {
  const navigate = useNavigate();
  const openStops = useOpenStops(selectedDay, onSelectDay, allDays);
  const { trip, status } = data;
  // 시간표가 있으면 일정 문서와 일차 정보(날짜·시각), 다시 만들 날도 있다
  const itinerary = trip.itinerary!;
  const infos = data.trip_days!;
  const activities = useMemo(
    () =>
      new Map(
        itinerary.days.flatMap((day) =>
          day.stops.flatMap((stop) => (isMeal(stop) ? [] : [[stop.place_id, stop.planned_activity] as const]))
        )
      ),
    [itinerary]
  );
  const mapPoints = useMemo(
    () =>
      allDays
        ? scheduleAllDaysMapPoints(itinerary, schedule)
        : scheduleMapPoints(itinerary, selectedDay, schedule.daily_routes.find((item) => item.day === selectedDay)),
    [allDays, itinerary, schedule, selectedDay]
  );
  // 전체 일정 보기의 범례와 일차 머리 점에 넣을 날(장소가 있는 날)
  const legendDays = allDays ? allDaysLegend(mapPoints) : [];
  // 다시 만들 날(만드는 중에는 알리지 않는다): 시간표를 만들지 못한 날은 여기서 다시 만들고(실패한 실행이 있으면 다시 시도로 처리),
  // 그 뒤로 일정을 고친 날은 일정 화면에서 다시 만든다
  const changedDays = status === "running" ? [] : data.changed_days!;
  const failures = new Map(schedule.failed_schedule_days.map((failure) => [failure.day, failure]));
  const failedDays = status === "failed" ? [] : changedDays.filter((day) => failures.has(day));
  const staleDays = changedDays.filter((day) => !failures.has(day));
  // 공항 도착 마감을 30분 넘게 넘긴 날. 출국일은 보통 화면 아래쪽이라 시간표 맨 위에서도 알린다
  const airportLateDays = schedule.daily_routes
    .filter((route) => missedAirportDeadline(route.daily_schedule))
    .map((route) => route.day);
  // 요금이 하나도 없는 시간표(요금을 저장하기 전에 만든 여행, 에이전트로 조회한 여행)에는 요금 안내를 보여 주지 않는다
  const hasFare = schedule.daily_routes.some((route) =>
    route.daily_schedule.some((block) => block.type === "move" && block.fare_yen != null)
  );
  // 여행이 멀어 가까운 날짜의 시간표로 조회한 이동이 있는지
  const usesCurrentTimetable = schedule.daily_routes.some((route) =>
    route.daily_schedule.some((block) => block.type === "move" && block.uses_current_timetable)
  );
  const lastDay = infos.length;

  return (
    <PlannerLayout
      rail={rail()}
      sidebar={
        <>
          {head}
          {failedDays.length > 0 ? (
            <FailedDaysRetry
              notice={failedDaysNotice(null, false)}
              // 서버는 다시 만들 날을 모두 만든다
              label={`${formatDays(changedDays)} 시간표 다시 만들기`}
              pending={actionPending}
              onRetry={() => void runAction(() => startSchedule(trip.id, trip.revision))}
            />
          ) : null}
          <StickyReviewBar errors={[actionError]} />
          {staleDays.length > 0 ? (
            <p className="trip-day-notice">
              {formatDays(staleDays)} 시간표는 지금 일정과 달라요. 일정에서 시간표를 다시 만들어 주세요.
            </p>
          ) : null}
          {airportLateDays.length > 0 ? (
            <p className="trip-day-notice is-error">{formatDays(airportLateDays)}는 공항 도착 마감을 넘겨요.</p>
          ) : null}
          <TripInfoStrip itinerary={itinerary} period={periodOf(trip.input)} />
          {hasFare ? <p className="trip-schedule-note">교통비는 1인 요금이에요.</p> : null}
          {usesCurrentTimetable ? <p className="trip-schedule-note">이동 시간은 지금 시간표 기준이에요.</p> : null}
          <div className="itinerary-stack">
            {infos.map((info) => {
              const dailyRoute = schedule.daily_routes.find((route) => route.day === info.day);
              const noticeCount = dailyRoute ? countDayNotices(dailyRoute.daily_schedule) : 0;
              const airportNotice = dailyRoute ? missedAirportDeadline(dailyRoute.daily_schedule) : null;
              const failure = failures.get(info.day);
              const placeIds = dailyRoute ? scheduleDayPlaceIds(dailyRoute) : [];
              // 이동만 하는 날이라도 장소를 넣었으면 보통 날처럼 들른 곳과 안내를 보여 준다
              const movesOnly = info.move_only && !(dailyRoute && dailyRoute.transit_legs.length > 1);

              return (
                <TripDaySection
                  key={info.day}
                  day={info.day}
                  travelDate={info.travel_date}
                  badge={noticeCount > 0 ? `안내 ${noticeCount}` : undefined}
                  actions={
                    noticeCount > 0 || airportNotice ? (
                      // 그날을 고른 채 일정으로 가서 순서·머무는 시간·식당을 고친다
                      <button
                        type="button"
                        className="trip-place-move"
                        onClick={() => {
                          onSelectDay(info.day);
                          navigate(`/trips/${trip.id}/plan`);
                        }}
                      >
                        일정에서 고치기
                      </button>
                    ) : undefined
                  }
                  mapsPlaceIds={placeIds}
                  moveOnly={movesOnly}
                  photoCredit={hasShownPhoto(photoFor, placeIds)}
                  dotColor={legendDays.includes(info.day) ? dayColor(info.day) : undefined}
                  selected={!allDays && info.day === selectedDay}
                  onSelect={onSelectDay}
                >
                  {airportNotice ? (
                    <p className="trip-day-notice is-error">
                      {`공항 도착 마감 ${formatBlockTime(dailyRoute!.source.end_by, info.travel_date)}보다 ${airportNotice.over_minutes}분 늦게 도착해요.`}
                      <span className="trip-day-notice-reason">이대로면 비행기를 놓칠 수 있어요.</span>
                    </p>
                  ) : null}
                  {failure ? (
                    <p className="trip-day-notice is-error">
                      이 날은 시간표를 만들지 못했어요.
                      <span className="trip-day-notice-reason">{failure.reason}</span>
                    </p>
                  ) : null}
                  {dailyRoute ? (
                    <DaySchedule
                      dailyRoute={dailyRoute}
                      lastDay={lastDay}
                      openStops={openStops}
                      activities={activities}
                      photoFor={photoFor}
                      endNote={arrivalNote(dailyRoute, movesOnly, info.day === lastDay)}
                    />
                  ) : null}
                </TripDaySection>
              );
            })}
          </div>
        </>
      }
      map={
        <>
          <GooglePlanMap
            points={mapPoints}
            fallbackQuery={mapFallbackQuery(trip.input.prefecture)}
            routeFitRequestId={mapFitRequestId}
            highlightedPlaceId={openStops.highlightedPlaceId}
          />
          {/* 시간표 지도에는 식당 보기가 없어 같은 자리에 [전체 일정] 버튼만 둔다 */}
          <div className="map-top-controls">
            <div className="map-control-row">
              <AllDaysButton on={allDays} onToggle={onToggleAllDays} />
            </div>
            {allDays ? <DayLegend days={legendDays} /> : null}
          </div>
        </>
      }
    />
  );
}
