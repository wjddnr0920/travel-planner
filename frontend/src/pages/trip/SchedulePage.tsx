import { useMemo, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import TripAnchorStrip from "../../components/trip/TripAnchorStrip";
import TripDaySection from "../../components/trip/TripDaySection";
import { StickyReviewBar } from "../../components/trip/TripReviewBar";
import { AnchorStop, MealStop, PlaceStop, StopGap, dayAnchorKinds } from "../../components/trip/TripStops";
import { hasShownPhoto, mealPlaceIds, type StopPhoto } from "../../lib/placePhotos";
import { isFoodPlace } from "../../lib/placesDraft";
import { AIRPORT_DEADLINE_GRACE_MINUTES, airportDeadlineNotice, missedAirportDeadline } from "../../lib/scheduleNotices";
import { MEAL_LABELS, formatClock, formatDays, formatDistance, formatFare, minutesBetween } from "../../lib/tripFormat";
import { mapFallbackQuery, toMapPoint } from "../../lib/tripMap";
import type {
  PlanRoutePoint,
  TripDailyRoute,
  TripDailyRouteInput,
  TripRoutesResult,
  TripScheduleBlock,
  TripScheduleNotice,
  TripScheduleResult,
  TripWithRun
} from "../../types";
import type { TripStagePageProps } from "./tripStagePage";
import { type OpenStops, useOpenStops } from "./useOpenStops";

interface SchedulePageProps extends TripStagePageProps {
  routes: TripRoutesResult;
  schedule: TripScheduleResult;
}

// 시간표의 이동 순서대로 본 그날 장소: 출발지, 식당·관광지, 도착지
function routePlaces(route: TripDailyRoute) {
  return [route.transit_legs[0].origin.place, ...route.transit_legs.map((leg) => leg.destination.place)];
}

// 고른 날의 지도 마커: 시간표의 이동 순서. 기준 장소에서 바로 하는 식사처럼 같은 장소가 이어지면 한 번만 찍는다.
// 시간표가 없는 날(동선·시간표 실패)은 출발지·도착지만 찍는다
function scheduleMapPoints(dayInput: TripDailyRouteInput, route: TripDailyRoute | undefined): PlanRoutePoint[] {
  if (!route) {
    return [toMapPoint(dayInput.start, dayInput.start.place_type), toMapPoint(dayInput.end, dayInput.end.place_type)];
  }

  const points: PlanRoutePoint[] = [];
  // 이동의 식당 장소에는 음식 종류가 없어, 그날 식사의 식당(같은 Google 장소)에서 찾는다
  const categoryByPlaceId = new Map(
    route.selected_meals.flatMap((meal) =>
      meal.selected ? [[meal.selected.restaurant.google_place_id, meal.selected.restaurant.category] as const] : []
    )
  );

  for (const place of routePlaces(route)) {
    if (points.length > 0 && points[points.length - 1].placeId === place.place_id) {
      continue;
    }
    points.push(toMapPoint(place, place.place_type, categoryByPlaceId.get(place.place_id)));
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

// 블록에 붙는 사실 안내. 확인 필요는 앞에 표시를 붙여 실제로 어긋나는 사실과 구분한다.
// 공항 도착 마감 안내는 그날 맨 위나 도착 카드 아래에 따로 보여 주므로 빼고, 남는 안내가 없으면 아무것도 그리지 않는다
function noticeLines(notices: TripScheduleNotice[] | undefined): ReactNode {
  const lines = (notices ?? []).filter((notice) => notice.kind !== "airport_deadline");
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
        : (block.notices ?? []).filter((notice) => notice.level === "notice" && notice.kind !== "airport_deadline")
            .length),
    0
  );
}

// 도착 카드 아래에 붙이는 가벼운 안내. 일정은 그대로 두고 알리기만 한다.
// 출국일은 공항 도착 마감보다 30분까지 늦을 때다(그보다 늦으면 그날 맨 위에 따로 알린다).
// 다른 날은 AI 추천 일정에서 하루 끝 시각보다 늦게 끝날 때다. 하루 끝은 넘겨도 되는 권장 시각이고,
// 직접 일정은 하루 끝을 입력받지 않아(23:59) 알리지 않는다. 이동만 하는 날은 공항↔숙소 이동뿐이라 하루 끝을 알리지 않는다
function arrivalNote(dayInput: TripDailyRouteInput, blocks: TripScheduleBlock[], aiTrip: boolean): string | undefined {
  if (dayInput.end_time_is_strict) {
    const notice = airportDeadlineNotice(blocks);
    return notice && notice.over_minutes! <= AIRPORT_DEADLINE_GRACE_MINUTES
      ? `공항 도착 마감 ${formatClock(dayInput.end_by)}보다 ${notice.over_minutes}분 늦게 도착해요`
      : undefined;
  }
  if (!aiTrip || dayInput.move_only || blocks.length === 0) {
    return undefined;
  }
  const late = minutesBetween(dayInput.end_by, blocks[blocks.length - 1].end_at);
  return late > 0 ? `하루 끝 ${formatClock(dayInput.end_by)}보다 ${late}분 늦게 끝나요` : undefined;
}

// 관광지 블록의 순서 번호(지도 마커와 같다). 다른 블록은 null
function visitNumbers(blocks: TripScheduleBlock[]): Array<number | null> {
  let count = 0;
  return blocks.map((block) => (block.type === "visit" ? ++count : null));
}

interface DayScheduleProps {
  dailyRoute: TripDailyRoute;
  lastDay: number;
  openStops: OpenStops;
  // 장소 문서에서 먹고 마시는 곳(장소에 넣은 카페·바)인 장소. 들르는 시간을 "관람" 없이 보여 준다
  foodPlaceIds: Set<string>;
  photoFor: (placeId: string) => StopPhoto;
  // 도착 카드 아래에 붙이는 가벼운 안내(하루 끝, 출국일 공항 도착 마감 30분까지)
  endNote?: string;
}

// 하루 시간표에서 사진을 보여 주는 장소: 관람 블록의 장소와 식사 식당
function scheduleDayPhotoIds(dailyRoute: TripDailyRoute): string[] {
  return [
    ...dailyRoute.daily_schedule.flatMap((block) => (block.type === "visit" ? [block.place_id] : [])),
    ...mealPlaceIds(dailyRoute.selected_meals)
  ];
}

// 하루 시간표: 출발지 → 이동·여유 시간·관람·식사 → 도착지.
// 관광지와 식사는 장소·동선과 같은 블록에 시각을 붙이고, 이동과 여유 시간은 블록 사이 한 줄로 보여 준다.
// 카페·바는 관광지처럼 들르지만, 식사처럼 시각과 머무는 시간만 보여 준다
function DaySchedule({ dailyRoute, lastDay, openStops, foodPlaceIds, photoFor, endNote }: DayScheduleProps) {
  const { day, travel_date: travelDate, daily_schedule: blocks } = dailyRoute;
  const anchors = dayAnchorKinds(day, lastDay);
  // 이 시간표를 만든 동선의 장소와 식사 계획
  const places = routePlaces(dailyRoute);
  const placesById = new Map(places.map((place) => [place.place_id, place]));
  const mealsByType = new Map(dailyRoute.selected_meals.map((meal) => [meal.meal_type, meal]));
  const numbers = visitNumbers(blocks);
  const clock = (dateTime: string) => formatBlockTime(dateTime, travelDate);

  return (
    <ol className="trip-stop-list">
      <AnchorStop
        kind={anchors.start}
        placeName={places[0].place_name}
        time={blocks.length > 0 ? `${clock(blocks[0].start_at)} 출발` : undefined}
        {...openStops.anchor(day, places[0].place_id)}
      />
      {blocks.map((block, index) => {
        if (block.type === "move") {
          // 추정 이동은 조회 과정을 적은 긴 설명 대신 추정 표시·확인 필요 안내·길찾기만 보여 준다
          return (
            <StopGap
              key={`move-${index}`}
              kind="move"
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
          const meal = mealsByType.get(block.meal_type)!;
          const stopKey = `${day}:${block.meal_type}`;
          return (
            <MealStop
              key={stopKey}
              label={MEAL_LABELS[block.meal_type]}
              title={meal.selected?.restaurant.name ?? "추천 식당 없음"}
              unset={meal.selected === null}
              time={{ range, length: `${block.minutes}분` }}
              notes={noticeLines(block.notices)}
              photo={meal.selected ? photoFor(meal.selected.restaurant.google_place_id) : undefined}
              {...openStops.card(stopKey, day, meal.selected?.restaurant.google_place_id ?? null)}
            >
              <p className="trip-stop-text">
                {meal.selected
                  ? `${placesById.get(meal.anchor_place_id)!.place_name} 근처 · ${formatDistance(meal.selected.distance_m)}`
                  : block.description}
              </p>
            </MealStop>
          );
        }

        const stopKey = `${day}:${block.place_id}`;
        const activity = placesById.get(block.place_id)!.planned_activity;
        const length = foodPlaceIds.has(block.place_id) ? `${block.minutes}분` : `${block.minutes}분 관람`;
        return (
          <PlaceStop
            key={stopKey}
            number={numbers[index]!}
            title={block.title}
            time={{ range, length }}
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

// ③ 시간표: 일차별 이동·여유 시간·관람·식사 시간표(읽기 전용)
export default function SchedulePage({
  data,
  routes,
  schedule,
  selectedDay,
  onSelectDay,
  mapFitRequestId,
  rail,
  head,
  actionError,
  photoFor
}: SchedulePageProps) {
  const navigate = useNavigate();
  const openStops = useOpenStops(selectedDay, onSelectDay);
  const mapPoints = useMemo(() => {
    // 동선 결과에는 모든 일차의 입력이 있다
    const dayInput = routes.daily_route_inputs.find((item) => item.day === selectedDay)!;
    const route = schedule.daily_routes.find((item) => item.day === selectedDay);
    return scheduleMapPoints(dayInput, route);
  }, [routes, schedule, selectedDay]);
  const staleNotice = staleScheduleNotice(data);
  // 공항 도착 마감을 30분 넘게 넘긴 날. 출국일은 보통 화면 아래쪽이라 시간표 맨 위에서도 알린다
  const airportLateDays = schedule.daily_routes
    .filter((route) => missedAirportDeadline(route.daily_schedule))
    .map((route) => route.day);
  // 요금이 하나도 없는 시간표(요금을 저장하기 전에 만든 여행, 에이전트로 조회한 여행)에는 요금 안내를 보여 주지 않는다
  const hasFare = schedule.daily_routes.some((route) =>
    route.daily_schedule.some((block) => block.type === "move" && block.fare_yen != null)
  );
  const lastDay = routes.daily_route_inputs.length;
  // 시간표가 있으면 장소 문서도 있다
  const foodPlaceIds = useMemo(
    () =>
      new Set(
        data.trip.places!.days.flatMap((day) => day.places.filter(isFoodPlace).map((place) => place.place_id))
      ),
    [data]
  );

  return (
    <PlannerLayout
      rail={rail}
      sidebar={
        <>
          {head}
          <StickyReviewBar errors={[actionError]} />
          {staleNotice ? <p className="trip-day-notice">{staleNotice}</p> : null}
          {airportLateDays.length > 0 ? (
            <p className="trip-day-notice is-error">{formatDays(airportLateDays)}는 공항 도착 마감을 넘겨요.</p>
          ) : null}
          {/* 시간표가 있으면 장소 문서도 있다 */}
          <TripAnchorStrip label="숙소와 공항" places={data.trip.places!} />
          {hasFare ? <p className="trip-fare-note">교통비는 1인 요금이에요.</p> : null}
          <div className="itinerary-stack">
            {routes.daily_route_inputs.map((dayInput) => {
              const dailyRoute = schedule.daily_routes.find((route) => route.day === dayInput.day);
              const failure = [...routes.failed_route_days, ...schedule.failed_schedule_days].find(
                (failedDay) => failedDay.day === dayInput.day
              );
              const noticeCount = dailyRoute ? countDayNotices(dailyRoute.daily_schedule) : 0;
              const airportNotice = dailyRoute ? missedAirportDeadline(dailyRoute.daily_schedule) : null;

              return (
                <TripDaySection
                  key={dayInput.day}
                  day={dayInput.day}
                  travelDate={dayInput.travel_date}
                  badge={noticeCount > 0 ? `안내 ${noticeCount}` : undefined}
                  actions={
                    noticeCount > 0 || airportNotice ? (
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
                  photoCredit={dailyRoute !== undefined && hasShownPhoto(photoFor, scheduleDayPhotoIds(dailyRoute))}
                  selected={dayInput.day === selectedDay}
                  onSelect={onSelectDay}
                >
                  {failure ? (
                    <p className="trip-day-notice is-error">
                      이 날은 일정을 만들지 못했어요.
                      <span className="trip-day-notice-reason">{failure.reason}</span>
                    </p>
                  ) : null}
                  {airportNotice ? (
                    <p className="trip-day-notice is-error">
                      {`공항 도착 마감 ${formatBlockTime(dayInput.end_by, dayInput.travel_date)}보다 ${airportNotice.over_minutes}분 늦게 도착해요.`}
                      <span className="trip-day-notice-reason">이대로면 비행기를 놓칠 수 있어요.</span>
                    </p>
                  ) : null}
                  {dailyRoute ? (
                    <DaySchedule
                      dailyRoute={dailyRoute}
                      lastDay={lastDay}
                      openStops={openStops}
                      foodPlaceIds={foodPlaceIds}
                      photoFor={photoFor}
                      endNote={arrivalNote(dayInput, dailyRoute.daily_schedule, data.trip.mode === "ai")}
                    />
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
          highlightedPlaceId={openStops.highlightedPlaceId}
        />
      }
    />
  );
}
