"""C(시간표) 단계의 날짜별 교통 조회·시간표 노드.

출발지, 일정의 들를 곳과 식사, 도착지를 순서대로 잇는 구간을 조회한다(하루 입력은 schedule_inputs가 만든다).
도착 후 관람·식사 시간을 더해 다음 출발 시각을 정하고, 이동·관람·식사 블록으로 시간표를 만든다.
기준 장소와 직선거리 1,000m 안의 음식점 사이 이동은 생략(0분)하고, 더 먼 음식점(반경을 넓혀 고른 식당, 사용자가 고른 식당)은
실제로 조회한다. 관광지와 식당이 영업 중이면 도착하자마자 관람·식사를 시작하고, 열기 전이면 여는 시각까지 기다려
여유 시간 블록으로 보여 준다(식당은 그 끼니의 시작 시간대 안에 열 때만 기다린다).
출국일에 장소 없이 이동만 하면 공항 도착 마감에서 직선거리 추정과 여유 시간을 빼 출발 시각을 정한다.
마지막으로 시간표 블록에 여행자가 알아야 할 사실(영업 안 함·영업 종료·공항 마감·이르거나 늦은 식사·대중교통이 없는 구간·확인 필요)을 붙인다.
"""

import logging
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from langgraph.runtime import Runtime

from backend.graphs.context import GraphContext
from backend.graphs.state import DailyScheduleState
from backend.models.schedule import (
    MealBlock,
    MoveBlock,
    RouteVisit,
    ScheduleBlock,
    ScheduleDayInput,
    ScheduleNotice,
    TransitLeg,
    TransitResult,
    VisitBlock,
    WaitBlock,
)
from backend.rules import (
    DEPARTURE_MOVE_BUFFER_MINUTES,
    LATE_DEPARTURE_NOTICE_MINUTES,
    MEAL_MOVE_SKIP_MAX_M,
    MEAL_START_WINDOWS,
    MEAL_TIME_NOTICE_MINUTES,
    TIMEZONE_NAME,
)
from backend.services.cached_transit import CachedTransitDay
from backend.services.transit import build_directions_url, estimate_travel, straight_distance_km

logger = logging.getLogger(__name__)

MEAL_LABELS = {"lunch": "점심", "dinner": "저녁"}


# 같은 장소이거나 음식점과 그 기준 장소가 연속한 구간이면 이동 생략 사유를 반환한다(양방향).
# 음식점이 기준 장소에서 직선거리 1,000m보다 멀면 생략하지 않고 이동을 조회한다.
def get_move_skip_reason(
    origin: RouteVisit,
    destination: RouteVisit,
) -> str | None:
    if origin.place.place_id == destination.place.place_id:
        return "동일 장소이므로 이동 없음"

    if straight_distance_km(origin.place, destination.place) * 1000 > MEAL_MOVE_SKIP_MAX_M:
        return None

    # 기준 장소 → 주변 음식점
    if (
        origin.activity_type != "meal"
        and destination.activity_type == "meal"
        and destination.anchor_place_id == origin.place.place_id
    ):
        return "기준 장소에서 주변 음식점까지 이동 생략"

    # 주변 음식점 → 기준 장소
    if (
        origin.activity_type == "meal"
        and destination.activity_type != "meal"
        and origin.anchor_place_id == destination.place.place_id
    ):
        return "주변 음식점에서 기준 장소까지 이동 생략"

    return None


# 일정 시각을 10분 단위로 내린다.
def floor_to_10_minutes(value: datetime) -> datetime:
    return value.replace(
        minute=(value.minute // 10) * 10,
        second=0,
        microsecond=0,
    )


# 일정 시각을 10분 단위로 올린다.
def ceil_to_10_minutes(value: datetime) -> datetime:
    rounded = floor_to_10_minutes(value)
    return rounded if value == rounded else rounded + timedelta(minutes=10)


# 열기 전에 도착했을 때 관람·식사를 시작하기까지 기다리는 시간(분). 시작 시각은 10분 단위로 올린다.
# 영업 중에 도착하면 바로 시작하고, 영업 구간 밖이면 그날 다음으로 여는 시각까지 기다린다.
# 식당은 그 끼니의 시작 시간대가 끝나기 전에 열 때만 기다린다(점심에 17:00에 여는 식당은 기다리지 않고 영업하지 않는다고 안내한다).
# 영업시간을 모르거나 그날 더 열지 않으면 기다리지 않는다.
def get_wait_minutes(travel_date: date, destination: RouteVisit, arrival: datetime) -> int:
    intervals = destination.opening_intervals
    if destination.activity_type not in ("visit", "meal") or intervals is None:
        return 0
    day_start = datetime.combine(travel_date, time(0), tzinfo=arrival.tzinfo)
    arrival_minute = (arrival - day_start).total_seconds() / 60
    if any(open_at <= arrival_minute < close_at for open_at, close_at in intervals):
        return 0

    latest = float("inf")
    if destination.activity_type == "meal":
        window_end = MEAL_START_WINDOWS[destination.meal_type][1]
        latest = window_end.hour * 60 + window_end.minute
    next_opens = [open_at for open_at, _ in intervals if arrival_minute < open_at <= latest]
    if not next_opens:
        return 0
    start_at = ceil_to_10_minutes(day_start + timedelta(minutes=min(next_opens)))
    return int((start_at - arrival).total_seconds() // 60)


# 그날 조회를 열어 구간을 순서대로 조회하고, 끝나면 닫는다(빌린 브라우저 조회는 그날 창 하나를 쓴다)
def collect_transit_times_node(
    state: DailyScheduleState,
    runtime: Runtime[GraphContext],
) -> dict:
    with runtime.context.transit.open_day() as transit_day:
        return {"transit_legs": collect_transit_legs(state["day_input"], transit_day)}


# 교통 조회와 활동 시간 누적: 생략 구간은 조회 없이 0분, 나머지는 재시도·추정을 포함해 조회한다.
# 일반 조회의 일정상 도착은 10분 단위로 올리고, 이동 생략 시 이전 활동 종료 직후 도착한다.
# 일찍 도착하면 기다린 뒤 관람·식사를 시작한다(get_wait_minutes).
# 출국일에 장소 없이 이동만 하면 공항 도착 마감에서 직선거리로 추정한 이동 시간과 여유 시간을 빼 숙소 출발 시각으로 삼는다.
# 이동만 하는 날이라도 장소를 넣었으면 보통 날처럼 일정 시작 시각부터 계산한다(늦게 끝나는 것은 안내한다).
def collect_transit_legs(
    day_input: ScheduleDayInput,
    transit_day: CachedTransitDay,
) -> list[TransitLeg]:
    visits = day_input.visits
    japan_tz = ZoneInfo(TIMEZONE_NAME)

    # 종료 시각이 필수 마감인 날이 출국일
    if day_input.move_only and day_input.end_time_is_strict and len(visits) == 2:
        minutes, _ = estimate_travel(
            straight_distance_km(visits[0].place, visits[-1].place)
        )
        # 직선거리 추정은 실제보다 짧을 수 있어 여유를 더 둔다
        current_time = floor_to_10_minutes(
            day_input.end_by.replace(tzinfo=japan_tz)
            - timedelta(minutes=minutes + DEPARTURE_MOVE_BUFFER_MINUTES)
        )
    else:
        current_time = ceil_to_10_minutes(
            day_input.start_at.replace(tzinfo=japan_tz)
        )

    transit_legs = []

    for origin, destination in zip(visits, visits[1:]):
        origin_place = origin.place
        destination_place = destination.place

        logger.info(
            "%s → %s",
            origin_place.place_name,
            destination_place.place_name,
        )

        skip_reason = get_move_skip_reason(origin, destination)
        move_skipped = skip_reason is not None

        if move_skipped:
            transit = TransitResult(
                success=True,
                departure_at=current_time,
                arrival_at=current_time,
                route_summary=skip_reason,
            )

            # 이동 생략 시 이전 활동 종료 직후 다음 활동 시작
            scheduled_arrival = current_time

        else:
            transit = transit_day.lookup(
                origin=origin_place,
                destination=destination_place,
                departure_at=current_time,
            )

            scheduled_arrival = ceil_to_10_minutes(
                transit.arrival_at.astimezone(japan_tz)
            )

        # 일찍 도착하면 기다린 뒤 관람·식사를 시작한다
        wait_minutes = get_wait_minutes(day_input.travel_date, destination, scheduled_arrival)

        # 관광지는 관람 시간, 음식점은 식사 시간 반영
        activity_end = scheduled_arrival + timedelta(
            minutes=wait_minutes + destination.duration_minutes
        )

        # 출발·도착 항목과 조회 결과를 그대로 보존
        transit_legs.append(
            TransitLeg(
                origin=origin,
                destination=destination,
                requested_departure_at=current_time,
                transit=transit,
                move_skipped=move_skipped,
                scheduled_arrival_at=scheduled_arrival,
                travel_minutes=int(
                    (scheduled_arrival - current_time).total_seconds() / 60
                ),
                wait_minutes=wait_minutes,
                next_departure_at=(
                    activity_end
                    if destination.activity_type != "end"
                    else None
                ),
            )
        )

        current_time = activity_end

    return transit_legs


# 표시용 시간표 구성: 교통 구간을 이동·여유 시간·관람·식사 블록으로 바꾼다.
# 생략한 이동과 최종 도착지의 활동 블록은 만들지 않는다.
def build_daily_schedule_node(
    state: DailyScheduleState,
) -> dict:
    daily_schedule: list[ScheduleBlock] = []

    for leg in state["transit_legs"]:
        destination = leg.destination
        place = destination.place

        if not leg.move_skipped:
            daily_schedule.append(
                MoveBlock(
                    type="move",
                    title=f"{leg.origin.place.place_name} → {place.place_name}",
                    start_at=leg.requested_departure_at,
                    end_at=leg.scheduled_arrival_at,
                    minutes=leg.travel_minutes,
                    description=leg.transit.route_summary,
                    fare_yen=leg.transit.fare_yen,
                    is_estimated=leg.transit.is_estimated,
                    no_transit=leg.transit.no_transit,
                    uses_current_timetable=leg.transit.uses_current_timetable,
                    directions_url=build_directions_url(
                        leg.origin.place, place, travel_mode="driving" if leg.transit.no_transit else "transit",
                    ),
                )
            )

        # 최종 도착지에는 관람·식사 블록을 만들지 않음
        if destination.activity_type == "end":
            continue

        # 일찍 도착해 기다리면 도착부터 시작까지 여유 시간 블록을 넣는다
        activity_start = leg.scheduled_arrival_at + timedelta(minutes=leg.wait_minutes)
        if leg.wait_minutes:
            daily_schedule.append(
                WaitBlock(
                    type="wait",
                    title="여유 시간",
                    start_at=leg.scheduled_arrival_at,
                    end_at=activity_start,
                    minutes=leg.wait_minutes,
                    description="여는 시각까지",
                )
            )

        # 관람·식사 공통 시각과 지도 표시용 장소 정보. 추천 식당이 없는 식사는 앞 장소 주변이다
        stay_fields = dict(
            title=place.place_name,
            start_at=activity_start,
            end_at=leg.next_departure_at,
            minutes=destination.duration_minutes,
            place_id=place.place_id,
            latitude=place.latitude,
            longitude=place.longitude,
            address=place.address,
        )

        daily_schedule.append(
            MealBlock(type="meal", meal_type=destination.meal_type, **stay_fields)
            if destination.activity_type == "meal"
            else VisitBlock(type="visit", **stay_fields)
        )

    return {"daily_schedule": daily_schedule}


# 여행 날짜 0시 기준 분을 "HH:MM"으로 쓴다. 자정을 넘기면 "다음 날 HH:MM",
# 0시 전이면 "전날 HH:MM"(새벽 출국일에는 숙소 출발과 공항 도착 마감이 여행 날짜의 전날이다)
def format_day_minute(minute: int) -> str:
    hour, rest = divmod(minute % 1440, 60)
    text = f"{hour:02d}:{rest:02d}"
    if minute >= 1440:
        return f"다음 날 {text}"
    if minute < 0:
        return f"전날 {text}"
    return text


# 관람·식사 시간(여행 날짜 0시 기준 분)이 영업 구간 안인지 보고 안내를 만든다.
# 시작할 때 영업하지 않으면 closed_message, 끝나기 전에 문을 닫으면 넘는 분 수를 안내한다.
# 영업시간을 모르면 안내하지 않는다(대부분 거리나 동네처럼 원래 영업시간이 없는 곳이다)
def opening_notices(
    intervals: list[tuple[int, int]] | None,
    start: int,
    end: int,
    closed_message: str,
) -> list[ScheduleNotice]:
    if intervals is None:
        return []

    current = next(((open_at, close_at) for open_at, close_at in intervals if open_at <= start < close_at), None)
    if current is None:
        message = "이날은 쉬는 날이에요" if not intervals else closed_message
        return [ScheduleNotice(kind="closed_on_arrival", level="notice", message=message)]

    over = end - current[1]
    if over > 0:
        return [
            ScheduleNotice(
                kind="closes_during",
                level="notice",
                message=f"{format_day_minute(current[1])}에 문을 닫아 {over}분 넘어요",
                over_minutes=over,
            )
        ]
    return []


# 시간표 블록에 여행자가 알아야 할 사실을 붙인다. 계획을 평가하지 않고 사실만 적는다.
# 관람: 도착했을 때 영업 안 함, 관람 중 영업 종료.
# 식사: 추천 식당 없음, 식사 시각에 영업 안 함·식사 중 영업 종료, 시작 시간대보다 MEAL_TIME_NOTICE_MINUTES 넘게 이르거나 늦은 시작.
# 이동: 대중교통 경로가 없는 구간, 추정 이동 시간, 요청 시각에 탈 교통편 없음(한참 늦은 출발).
# 출국일: 공항 도착 마감 초과. 그날 마지막 블록(공항으로 가는 이동이나 공항 식사)에 붙인다.
# 안내는 매번 처음부터 다시 채운다(여유 시간 블록에는 안내가 없다).
def attach_schedule_notices_node(state: DailyScheduleState) -> dict:
    day_input = state["day_input"]
    japan_tz = ZoneInfo(TIMEZONE_NAME)
    day_start = datetime.combine(day_input.travel_date, time(0), tzinfo=japan_tz)
    blocks = state["daily_schedule"]

    def day_minute(value: datetime) -> int:
        return int((value - day_start).total_seconds() // 60)

    # 이동 블록은 생략하지 않은 구간마다, 관람·식사 블록은 들른 곳마다 같은 순서로 만들어진다(build_daily_schedule_node)
    moved_legs = iter([leg for leg in state["transit_legs"] if not leg.move_skipped])
    stays = iter(day_input.visits[1:-1])

    # 종료 시각이 필수 마감인 날(출국일)은 마지막 구간의 도착이 공항 도착이다. 공항 1,000m 안 식당에서 먹어
    # 그 구간 이동을 생략했으면 식사가 끝나는 시각이 공항 도착이고, 그 식사가 그날 마지막 블록이다
    airport_notices: list[ScheduleNotice] = []
    if day_input.end_time_is_strict:
        deadline = day_minute(day_input.end_by.replace(tzinfo=japan_tz))
        late = day_minute(state["transit_legs"][-1].scheduled_arrival_at) - deadline
        if late > 0:
            ending = "늦어요" if blocks[-1].type == "move" else "늦게 끝나요"
            airport_notices.append(
                ScheduleNotice(
                    kind="airport_deadline",
                    level="notice",
                    message=f"공항 도착 마감 {format_day_minute(deadline)}보다 {late}분 {ending}",
                    over_minutes=late,
                )
            )

    noticed_blocks: list[ScheduleBlock] = []

    for index, block in enumerate(blocks):
        notices: list[ScheduleNotice] = []

        if block.type == "visit":
            notices = opening_notices(
                next(stays).opening_intervals,
                day_minute(block.start_at),
                day_minute(block.end_at),
                "도착했을 때 영업하지 않아요",
            )

        elif block.type == "meal":
            meal = next(stays)
            label = MEAL_LABELS[block.meal_type]

            if meal.place.place_type != "restaurant":
                notices.append(ScheduleNotice(kind="no_restaurant", level="check", message="추천 식당이 없어요"))
            else:
                notices += opening_notices(
                    meal.opening_intervals,
                    day_minute(block.start_at),
                    day_minute(block.end_at),
                    f"{label} 시각에 영업하지 않아요",
                )

            window_start, window_end = MEAL_START_WINDOWS[block.meal_type]
            early = window_start.hour * 60 + window_start.minute - day_minute(block.start_at)
            late = day_minute(block.start_at) - (window_end.hour * 60 + window_end.minute)
            if early > MEAL_TIME_NOTICE_MINUTES:
                notices.append(
                    ScheduleNotice(
                        kind="early_meal",
                        level="notice",
                        message=f"{label}이 {window_start:%H:%M}보다 {early}분 일찍 시작해요",
                        over_minutes=early,
                    )
                )
            elif late > MEAL_TIME_NOTICE_MINUTES:
                notices.append(
                    ScheduleNotice(
                        kind="late_meal",
                        level="notice",
                        message=f"{label}이 {window_end:%H:%M}보다 {late}분 늦게 시작해요",
                        over_minutes=late,
                    )
                )

        elif block.type == "move":
            leg = next(moved_legs)
            if block.no_transit:
                notices.append(ScheduleNotice(kind="no_transit", level="notice", message="대중교통이 없는 구간이에요"))
            elif block.is_estimated:
                notices.append(ScheduleNotice(kind="estimated_move", level="check", message="이동 시간은 추정값이에요"))

            # 교통편이 요청 시각보다 한참 늦게 출발하면 그 시각엔 탈 수 있는 교통편이 없다(예: 운행이 끝난 로프웨이)
            departure = leg.transit.departure_at
            if departure is not None:
                waited = int((departure - leg.requested_departure_at).total_seconds() // 60)
                if waited > LATE_DEPARTURE_NOTICE_MINUTES:
                    notices.append(
                        ScheduleNotice(
                            kind="late_departure",
                            level="notice",
                            message=(
                                f"{format_day_minute(day_minute(leg.requested_departure_at))}에는 탈 수 있는 교통편이 없어 "
                                f"{format_day_minute(day_minute(departure))}에 출발해요"
                            ),
                            over_minutes=waited,
                        )
                    )

        # 공항 도착 마감 안내는 그날 마지막 블록에 붙인다
        if index == len(blocks) - 1:
            notices += airport_notices

        noticed_blocks.append(block if block.type == "wait" else block.model_copy(update={"notices": notices}))

    return {"daily_schedule": noticed_blocks}
