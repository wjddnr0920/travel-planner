"""C(시간표) 단계의 날짜별 교통 조회·시간표 노드."""

from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import pytest

from backend.graphs.nodes.daily_schedule import (
    attach_schedule_notices_node,
    build_daily_schedule_node,
    ceil_to_10_minutes,
    collect_transit_times_node,
    get_move_skip_reason,
    get_wait_minutes,
    opening_notices,
)
from backend.models.routes import RoutePlace
from backend.models.schedule import RouteVisit, ScheduleDayInput
from backend.services.transit import build_directions_url
from tests.fakes import BASE_LAT, route_place

TOKYO = ZoneInfo("Asia/Tokyo")


def test_ceil_to_10_minutes():
    def at(hour, minute, second=0):
        return datetime(2027, 1, 15, hour, minute, second, tzinfo=TOKYO)

    assert ceil_to_10_minutes(at(10, 0)) == at(10, 0)
    assert ceil_to_10_minutes(at(10, 1)) == at(10, 10)
    assert ceil_to_10_minutes(at(10, 59, 30)) == at(11, 0)


TRAVEL_DATE = date(2027, 1, 15)
HOTEL = route_place("pid-hotel", "hotel", place_name="호텔")
# 호텔(도톤보리 부근)에서 직선거리 약 36km. 직선거리 추정은 대중교통 62분
AIRPORT = route_place("pid-kix", "airport", place_name="간사이 국제공항", latitude=34.4320, longitude=135.2304)


def visit(place_id: str, activity_type: str, anchor: str | None = None, **fields) -> RouteVisit:
    return RouteVisit(
        place=route_place(place_id, "restaurant" if activity_type == "meal" else "attraction"),
        activity_type=activity_type,
        anchor_place_id=anchor,
        meal_type="lunch" if activity_type == "meal" else None,
        **fields,
    )


def test_move_is_skipped_only_between_anchor_and_its_restaurant():
    assert get_move_skip_reason(visit("a", "visit"), visit("a", "end")) == "동일 장소이므로 이동 없음"
    assert get_move_skip_reason(visit("a", "visit"), visit("r", "meal", anchor="a")) == "기준 장소에서 주변 음식점까지 이동 생략"
    assert get_move_skip_reason(visit("r", "meal", anchor="b"), visit("b", "visit")) == "주변 음식점에서 기준 장소까지 이동 생략"
    assert get_move_skip_reason(visit("a", "visit"), visit("r", "meal", anchor="b")) is None


def meal_visit(meal_type: str, anchor: str, restaurant_id: str) -> RouteVisit:
    # 기준 장소 바로 옆에 있고 10:00~22:00 영업하는 식당의 60분 식사
    return RouteVisit(
        place=route_place(f"g-{restaurant_id}", "restaurant", place_name=f"식당 {restaurant_id}"),
        activity_type="meal", duration_minutes=60, restaurant_id=restaurant_id,
        meal_type=meal_type, anchor_place_id=anchor, opening_intervals=[(600, 1320)],
    )


def schedule_state() -> dict:
    # 호텔 → A(150분) → 점심 → B(270분) → 저녁 → 호텔. A와 B의 영업시간은 모른다
    return {"day_input": ScheduleDayInput(
        day=1, travel_date=TRAVEL_DATE,
        # 09:05 시작은 10분 단위로 올려 09:10에 출발
        start_at=datetime(2027, 1, 15, 9, 5), end_by=datetime(2027, 1, 15, 21, 0),
        end_time_is_strict=False, move_only=False,
        visits=[
            RouteVisit(place=HOTEL, activity_type="start"),
            RouteVisit(place=route_place("pid-a", place_name="A"), activity_type="visit", duration_minutes=150),
            # 식당은 영업 중이라 도착하자마자(12:00, 17:50) 먹는다
            meal_visit("lunch", "pid-a", "1"),
            RouteVisit(place=route_place("pid-b", place_name="B"), activity_type="visit", duration_minutes=270),
            meal_visit("dinner", "pid-b", "2"),
            RouteVisit(place=HOTEL, activity_type="end"),
        ],
    )}


# 하루 입력에서 A·점심·B·저녁의 자리
VISIT_A, LUNCH, VISIT_B, DINNER = 1, 2, 3, 4


def change_visit(state: dict, index: int, **fields) -> None:
    visits = state["day_input"].visits
    visits[index] = visits[index].model_copy(update=fields)


def test_transit_times_and_schedule_blocks(runtime, services):
    state = schedule_state()

    state.update(collect_transit_times_node(state, runtime))
    legs = state["transit_legs"]

    # 호텔→A 조회, A→식당 생략, 식당→B 조회, B→식당 생략, 식당→호텔 조회
    assert [leg.move_skipped for leg in legs] == [False, True, False, True, False]
    assert len(services.transit.calls) == 3

    # 가짜 교통은 15분: 09:10 출발 → 09:25 도착을 09:30으로 올림
    assert legs[0].requested_departure_at.strftime("%H:%M") == "09:10"
    assert legs[0].scheduled_arrival_at.strftime("%H:%M") == "09:30"
    # A 관람 150분 뒤 식당에 바로 도착(이동 생략), 식사 60분 뒤 출발
    assert legs[1].scheduled_arrival_at.strftime("%H:%M") == "12:00"
    assert legs[1].next_departure_at.strftime("%H:%M") == "13:00"
    assert [leg.wait_minutes for leg in legs] == [0, 0, 0, 0, 0]
    assert legs[-1].next_departure_at is None

    blocks = build_daily_schedule_node(state)["daily_schedule"]

    # 생략한 이동과 최종 도착지에는 블록을 만들지 않는다
    assert [block.type for block in blocks] == ["move", "visit", "meal", "move", "visit", "meal", "move"]
    # 이동 블록에는 그 구간의 Google Maps 길찾기 URL을 넣는다
    assert [block.directions_url for block in blocks if block.type == "move"] == [
        build_directions_url(leg.origin.place, leg.destination.place) for leg in legs if not leg.move_skipped
    ]


def test_meal_without_restaurant_stays_at_previous_place(runtime, services):
    state = schedule_state()
    # 점심 후보가 없어 식당 없이 A 주변에서 식사한다
    change_visit(state, LUNCH, place=state["day_input"].visits[VISIT_A].place, restaurant_id=None, opening_intervals=None)

    state.update(collect_transit_times_node(state, runtime))
    # A에서 그대로 식사하므로 A→점심 이동은 생략된다
    assert state["transit_legs"][1].move_skipped

    meal_block = build_daily_schedule_node(state)["daily_schedule"][2]
    assert (meal_block.type, meal_block.meal_type, meal_block.title, meal_block.place_id) == ("meal", "lunch", "A", "pid-a")


def restaurant_visit(latitude: float, anchor: str) -> RouteVisit:
    return RouteVisit(
        place=route_place("pid-restaurant", "restaurant", latitude=latitude),
        activity_type="meal",
        anchor_place_id=anchor,
        restaurant_id="1",
        meal_type="lunch",
    )


def test_move_to_restaurant_farther_than_1000m_is_looked_up():
    # 위도 0.008도는 약 890m, 0.01도는 약 1,110m
    near = restaurant_visit(BASE_LAT + 0.008, anchor="a")
    far = restaurant_visit(BASE_LAT + 0.01, anchor="a")

    assert get_move_skip_reason(visit("a", "visit"), near) == "기준 장소에서 주변 음식점까지 이동 생략"
    assert get_move_skip_reason(visit("a", "visit"), far) is None
    assert get_move_skip_reason(far, visit("a", "visit")) is None


def test_schedule_is_saved_without_calculation_only_fields(runtime, services):
    state = schedule_state()
    state.update(collect_transit_times_node(state, runtime))

    lunch = state["transit_legs"][1].model_dump(mode="json")["destination"]

    # 영업 구간은 계산할 때만 쓰고 문서에 남기지 않는다
    assert (lunch["meal_type"], lunch["restaurant_id"], lunch["anchor_place_id"]) == ("lunch", "1", "pid-a")
    assert "opening_intervals" not in lunch


def move_only_state(day: int, start: RoutePlace, end: RoutePlace, start_at: datetime, end_by: datetime) -> dict:
    # 3일 여행의 첫날이나 마지막 날
    return {"day_input": ScheduleDayInput(
        day=day, travel_date=date(2027, 1, 14 + day), start_at=start_at, end_by=end_by,
        end_time_is_strict=(day == 3), move_only=True,
        visits=[RouteVisit(place=start, activity_type="start"), RouteVisit(place=end, activity_type="end")],
    )}


def test_arrival_move_only_day_departs_after_midnight(runtime, services):
    # 23:30 입국이라 다음 날 00:30에 공항을 출발한다
    state = move_only_state(
        1, AIRPORT, HOTEL, start_at=datetime(2027, 1, 16, 0, 30), end_by=datetime(2027, 1, 15, 21, 0),
    )

    legs = collect_transit_times_node(state, runtime)["transit_legs"]

    assert [(leg.origin.place.place_id, leg.destination.place.place_id) for leg in legs] == [("pid-kix", "pid-hotel")]
    assert legs[0].requested_departure_at == datetime(2027, 1, 16, 0, 30, tzinfo=TOKYO)


def test_move_only_day_with_places_is_planned_from_day_start(runtime, services):
    # 10:30 출국(08:30 마감)이라 이동만 하는 마지막 날에 장소를 넣었으면 하루 시작(09:00)부터 계산하고 마감을 넘긴다고 알린다
    state = move_only_state(
        3, HOTEL, AIRPORT, start_at=datetime(2027, 1, 17, 9, 0), end_by=datetime(2027, 1, 17, 8, 30),
    )
    start, end = state["day_input"].visits
    sight = RouteVisit(place=route_place("pid-a", place_name="A"), activity_type="visit", duration_minutes=60)
    state["day_input"] = state["day_input"].model_copy(update={"visits": [start, sight, end]})

    blocks = noticed_schedule(state, runtime)

    assert [block.type for block in blocks] == ["move", "visit", "move"]
    assert blocks[0].start_at == datetime(2027, 1, 17, 9, 0, tzinfo=TOKYO)
    assert [notice.kind for notice in blocks[-1].notices] == ["airport_deadline"]


def test_departure_move_only_day_leaves_hotel_before_airport_deadline(runtime, services):
    # 10:30 출국이라 08:30까지 공항에 도착해야 한다
    state = move_only_state(
        3, HOTEL, AIRPORT, start_at=datetime(2027, 1, 17, 9, 0), end_by=datetime(2027, 1, 17, 8, 30),
    )

    legs = collect_transit_times_node(state, runtime)["transit_legs"]

    # 08:30에서 추정 62분과 여유 30분을 뺀 06:58을 10분 단위로 내려 06:50에 출발
    assert legs[0].requested_departure_at == datetime(2027, 1, 17, 6, 50, tzinfo=TOKYO)
    assert [block.type for block in build_daily_schedule_node({**state, "transit_legs": legs})["daily_schedule"]] == [
        "move",
    ]


def test_meal_before_opening_waits_until_open(runtime, services):
    state = schedule_state()
    # A를 12:00에 다 봤는데 점심 식당은 12:40에 열어 40분 기다린다
    change_visit(state, LUNCH, opening_intervals=[(760, 1320)])

    state.update(collect_transit_times_node(state, runtime))

    lunch_leg = state["transit_legs"][1]
    assert (lunch_leg.scheduled_arrival_at.strftime("%H:%M"), lunch_leg.wait_minutes) == ("12:00", 40)
    assert lunch_leg.next_departure_at.strftime("%H:%M") == "13:40"

    blocks = build_daily_schedule_node(state)["daily_schedule"]
    wait, meal = blocks[2], blocks[3]
    assert (wait.type, wait.title, wait.description, wait.minutes) == ("wait", "여유 시간", "여는 시각까지", 40)
    assert (wait.start_at.strftime("%H:%M"), wait.end_at.strftime("%H:%M")) == ("12:00", "12:40")
    assert (meal.type, meal.start_at.strftime("%H:%M")) == ("meal", "12:40")


def test_open_restaurant_serves_on_arrival(runtime, services):
    state = schedule_state()
    # A를 60분만 보면 10:30에 식당에 도착한다. 식당이 열려 있어 점심 시간대(11:00) 전이어도 바로 먹는다
    change_visit(state, VISIT_A, duration_minutes=60)

    state.update(collect_transit_times_node(state, runtime))

    lunch_leg = state["transit_legs"][1]
    assert (lunch_leg.scheduled_arrival_at.strftime("%H:%M"), lunch_leg.wait_minutes) == ("10:30", 0)
    assert lunch_leg.next_departure_at.strftime("%H:%M") == "11:30"


@pytest.mark.parametrize(
    ("meal_type", "intervals", "arrival", "expected"),
    [
        # 영업 중이면 시간대 전이어도 바로
        ("lunch", [(600, 1320)], time(10, 20), 0),
        # 열기 전이면 여는 시각까지. 시간대가 끝나는 시각(점심 13:00)에 여는 곳까지 기다린다
        ("lunch", [(690, 1320)], time(10, 20), 70),
        ("lunch", [(780, 1320)], time(12, 0), 60),
        # 시간대가 끝난 뒤에 여는 곳은 기다리지 않는다
        ("lunch", [(1020, 1320)], time(11, 0), 0),
        ("dinner", [(1170, 1380)], time(17, 0), 0),
        # 영업시간을 모르면 바로
        ("dinner", None, time(16, 0), 0),
    ],
)
def test_meal_wait_follows_opening_within_meal_window(meal_type, intervals, arrival, expected):
    meal = visit("g-1", "meal", opening_intervals=intervals).model_copy(update={"meal_type": meal_type})
    arrival_at = datetime.combine(TRAVEL_DATE, arrival, tzinfo=TOKYO)

    assert get_wait_minutes(TRAVEL_DATE, meal, arrival_at) == expected


def test_visit_before_opening_waits_until_open(runtime, services):
    state = schedule_state()
    # A는 10:00에 열어 09:30에 도착하면 30분 기다린다
    change_visit(state, VISIT_A, opening_intervals=[(600, 1080)])

    state.update(collect_transit_times_node(state, runtime))

    first_leg = state["transit_legs"][0]
    assert (first_leg.scheduled_arrival_at.strftime("%H:%M"), first_leg.wait_minutes) == ("09:30", 30)
    assert first_leg.next_departure_at.strftime("%H:%M") == "12:30"

    wait = build_daily_schedule_node(state)["daily_schedule"][1]
    assert (wait.type, wait.description) == ("wait", "여는 시각까지")


@pytest.mark.parametrize(
    ("intervals", "arrival", "expected"),
    [
        # 브레이크(12:00~13:00) 중에 도착하면 다시 여는 13:00까지
        ([(540, 720), (780, 1020)], time(12, 10), 50),
        # 여는 시각이 10분 단위가 아니면 올린 시각(09:50)까지
        ([(585, 1020)], time(9, 30), 20),
        # 영업 중
        ([(540, 1020)], time(9, 30), 0),
        # 그날 더 열지 않음(폐점 뒤)
        ([(540, 600)], time(10, 30), 0),
        # 쉬는 날
        ([], time(9, 30), 0),
        # 영업시간 미확인
        (None, time(9, 30), 0),
    ],
)
def test_visit_wait_follows_opening_intervals(intervals, arrival, expected):
    arrival_at = datetime.combine(TRAVEL_DATE, arrival, tzinfo=TOKYO)

    assert get_wait_minutes(TRAVEL_DATE, visit("pid-a", "visit", opening_intervals=intervals), arrival_at) == expected


def noticed_schedule(state: dict, runtime) -> list:
    state.update(collect_transit_times_node(state, runtime))
    state.update(build_daily_schedule_node(state))
    return attach_schedule_notices_node(state)["daily_schedule"]


def notice_texts(block) -> list[tuple[str, str, str]]:
    return [(notice.kind, notice.level, notice.message) for notice in block.notices]


@pytest.mark.parametrize(
    ("intervals", "start", "end", "expected"),
    [
        # 영업시간을 모르면 안내하지 않는다(대부분 거리나 동네처럼 영업시간이 없는 곳이다)
        (None, 600, 660, []),
        ([], 600, 660, [("closed_on_arrival", "notice", "이날은 쉬는 날이에요")]),
        # 10:00에 닫았는데 10:30에 시작
        ([(540, 600)], 630, 690, [("closed_on_arrival", "notice", "닫혀 있어요")]),
        ([(540, 690)], 600, 720, [("closes_during", "notice", "11:30에 문을 닫아 30분 넘어요")]),
        # 자정을 넘겨 01:00에 닫는 곳
        ([(1080, 1500)], 1440, 1530, [("closes_during", "notice", "다음 날 01:00에 문을 닫아 30분 넘어요")]),
        ([(540, 1020)], 600, 660, []),
    ],
)
def test_opening_notices(intervals, start, end, expected):
    notices = opening_notices(intervals, start, end, "닫혀 있어요")

    assert [(notice.kind, notice.level, notice.message) for notice in notices] == expected


def test_visit_notices_follow_opening_hours(runtime, services):
    state = schedule_state()
    # A는 11:30에 닫아 09:30~12:00 관람이 30분 넘고, B는 10:00에 닫아 13:20에 도착하면 닫혀 있다
    change_visit(state, VISIT_A, opening_intervals=[(540, 690)])
    change_visit(state, VISIT_B, opening_intervals=[(540, 600)])

    blocks = noticed_schedule(state, runtime)

    visit_a, visit_b = [block for block in blocks if block.type == "visit"]
    assert notice_texts(visit_a) == [("closes_during", "notice", "11:30에 문을 닫아 30분 넘어요")]
    assert visit_a.notices[0].over_minutes == 30
    assert notice_texts(visit_b) == [("closed_on_arrival", "notice", "도착했을 때 영업하지 않아요")]


def test_meal_notices_for_late_start_and_closing(runtime, services):
    state = schedule_state()
    # A를 260분 보면 13:50에 점심을 시작한다. 점심 식당은 14:00에 닫는다
    change_visit(state, VISIT_A, duration_minutes=260)
    change_visit(state, LUNCH, opening_intervals=[(600, 840)])

    blocks = noticed_schedule(state, runtime)

    lunch_block, dinner_block = [block for block in blocks if block.type == "meal"]
    assert lunch_block.start_at.strftime("%H:%M") == "13:50"
    assert notice_texts(lunch_block) == [
        ("closes_during", "notice", "14:00에 문을 닫아 50분 넘어요"),
        ("late_meal", "notice", "점심이 13:00보다 50분 늦게 시작해요"),
    ]
    assert lunch_block.notices[1].over_minutes == 50
    # 점심이 밀려 저녁도 19:40에 시작한다
    assert notice_texts(dinner_block) == [("late_meal", "notice", "저녁이 19:00보다 40분 늦게 시작해요")]


@pytest.mark.parametrize(
    ("minutes", "start", "expected"),
    [
        # A를 30분만 보면 10:00에 점심을 시작한다
        (30, "10:00", [("early_meal", "notice", "점심이 11:00보다 60분 일찍 시작해요")]),
        # 시작 시간대에서 30분까지 벗어난 것은 알리지 않는다
        (60, "10:30", []),
        (230, "13:20", []),
    ],
)
def test_meal_time_notice_only_far_from_meal_window(runtime, services, minutes, start, expected):
    state = schedule_state()
    change_visit(state, VISIT_A, duration_minutes=minutes)

    lunch_block = next(block for block in noticed_schedule(state, runtime) if block.type == "meal")

    assert (lunch_block.start_at.strftime("%H:%M"), notice_texts(lunch_block)) == (start, expected)


def test_meal_notice_when_restaurant_is_closed_at_meal_time(runtime, services):
    state = schedule_state()
    # 점심 식당은 17:00에 열고, 저녁 식당은 그날 쉰다
    change_visit(state, LUNCH, opening_intervals=[(1020, 1320)])
    change_visit(state, DINNER, opening_intervals=[])

    lunch_block, dinner_block = [block for block in noticed_schedule(state, runtime) if block.type == "meal"]

    # 점심 시간대가 끝난 뒤에 여는 식당이라 기다리지 않는다
    assert state["transit_legs"][LUNCH - 1].wait_minutes == 0
    assert notice_texts(lunch_block) == [("closed_on_arrival", "notice", "점심 시각에 영업하지 않아요")]
    assert notice_texts(dinner_block) == [("closed_on_arrival", "notice", "이날은 쉬는 날이에요")]


def test_check_notices_for_uncertain_information(runtime, services):
    state = schedule_state()
    # 점심은 추천 식당이 없고, 저녁 식당은 영업시간을 모른다
    change_visit(state, LUNCH, place=state["day_input"].visits[VISIT_A].place, restaurant_id=None, opening_intervals=None)
    change_visit(state, DINNER, restaurant_id=None, opening_intervals=None)
    state.update(collect_transit_times_node(state, runtime))
    # 첫 구간은 조회에 실패해 추정값을 썼다
    first = state["transit_legs"][0]
    state["transit_legs"][0] = first.model_copy(update={"transit": first.transit.model_copy(update={"is_estimated": True})})
    state.update(build_daily_schedule_node(state))

    blocks = attach_schedule_notices_node(state)["daily_schedule"]

    assert notice_texts(blocks[0]) == [("estimated_move", "check", "이동 시간은 추정값이에요")]
    # 영업시간을 모르는 관광지와 식당에는 안내가 없다
    assert [notice_texts(block) for block in blocks if block.type == "visit"] == [[], []]
    lunch_block, dinner_block = [block for block in blocks if block.type == "meal"]
    assert notice_texts(lunch_block) == [("no_restaurant", "check", "추천 식당이 없어요")]
    assert notice_texts(dinner_block) == []


# 택시 시간을 쓴 구간과, 택시 시간도 몰라 직선거리로 추정한 구간
@pytest.mark.parametrize("is_estimated", [False, True])
def test_no_transit_leg_has_notice_and_driving_directions(runtime, services, is_estimated):
    state = schedule_state()
    state.update(collect_transit_times_node(state, runtime))
    first = state["transit_legs"][0]
    transit = first.transit.model_copy(update={"no_transit": True, "is_estimated": is_estimated})
    state["transit_legs"][0] = first.model_copy(update={"transit": transit})
    state.update(build_daily_schedule_node(state))

    move = attach_schedule_notices_node(state)["daily_schedule"][0]

    assert (move.no_transit, move.is_estimated) == (True, is_estimated)
    # 추정이어도 이동 시간이 추정값이라는 안내 대신 이 안내만 붙인다
    assert notice_texts(move) == [("no_transit", "notice", "대중교통이 없는 구간이에요")]
    assert "travelmode=driving" in move.directions_url


def test_move_block_tells_that_the_current_timetable_was_used(runtime, services):
    state = schedule_state()
    state.update(collect_transit_times_node(state, runtime))
    first = state["transit_legs"][0]
    transit = first.transit.model_copy(update={"uses_current_timetable": True})
    state["transit_legs"][0] = first.model_copy(update={"transit": transit})

    moves = [block for block in build_daily_schedule_node(state)["daily_schedule"] if block.type == "move"]

    assert [move.uses_current_timetable for move in moves] == [True, False, False]


def test_airport_deadline_notice_on_departure_day(runtime, services):
    # 06:50에 숙소를 나섰지만 실제로 120분이 걸려 08:50에 공항에 도착한다
    services.transit.minutes = 120
    state = move_only_state(
        3, HOTEL, AIRPORT, start_at=datetime(2027, 1, 17, 9, 0), end_by=datetime(2027, 1, 17, 8, 30),
    )

    blocks = noticed_schedule(state, runtime)

    assert notice_texts(blocks[0]) == [("airport_deadline", "notice", "공항 도착 마감 08:30보다 20분 늦어요")]
    assert blocks[0].notices[0].over_minutes == 20


def test_airport_deadline_notice_on_previous_date(runtime, services):
    # 00:30 출국이라 공항 도착 마감이 여행 날짜의 전날 22:30이다.
    # 전날 20:50에 숙소를 나섰지만 실제로 120분이 걸려 22:50에 공항에 도착한다
    services.transit.minutes = 120
    state = move_only_state(
        3, HOTEL, AIRPORT, start_at=datetime(2027, 1, 17, 9, 0), end_by=datetime(2027, 1, 16, 22, 30),
    )

    blocks = noticed_schedule(state, runtime)

    assert blocks[0].start_at == datetime(2027, 1, 16, 20, 50, tzinfo=TOKYO)
    assert notice_texts(blocks[0]) == [("airport_deadline", "notice", "공항 도착 마감 전날 22:30보다 20분 늦어요")]


def test_airport_deadline_notice_on_airport_meal(runtime, services):
    # 21:00 출국이라 19:00까지 공항에 도착해야 한다. 저녁은 공항에서 약 170m 떨어진 터미널 식당이라
    # 식당 → 공항 이동을 생략하고, 18:10~19:10 식사가 끝나는 시각이 공항 도착이다
    state = schedule_state()
    state["day_input"] = state["day_input"].model_copy(
        update={"end_by": datetime(2027, 1, 15, 19, 0), "end_time_is_strict": True},
    )
    change_visit(state, -1, place=AIRPORT)
    terminal = route_place("g-2", "restaurant", place_name="식당 2", latitude=34.4335, longitude=135.2304)
    change_visit(state, DINNER, anchor_place_id="pid-kix", place=terminal)

    blocks = noticed_schedule(state, runtime)

    assert state["transit_legs"][-1].move_skipped
    move_to_dinner, dinner_block = blocks[-2:]
    assert (dinner_block.type, dinner_block.end_at.strftime("%H:%M")) == ("meal", "19:10")
    # 마감 안내는 공항 식사에 붙고, 식당으로 가는 이동에는 붙지 않는다
    assert notice_texts(move_to_dinner) == []
    assert notice_texts(dinner_block) == [("airport_deadline", "notice", "공항 도착 마감 19:00보다 10분 늦게 끝나요")]
    assert dinner_block.notices[0].over_minutes == 10


@pytest.mark.parametrize(
    ("departure", "expected"),
    [
        # 09:10 출발 요청에 같은 날 18:24 교통편
        (
            datetime(2027, 1, 15, 18, 24, tzinfo=TOKYO),
            [("late_departure", "notice", "09:10에는 탈 수 있는 교통편이 없어 18:24에 출발해요")],
        ),
        # 운행이 끝나 다음 날 첫 운행
        (
            datetime(2027, 1, 16, 8, 47, tzinfo=TOKYO),
            [("late_departure", "notice", "09:10에는 탈 수 있는 교통편이 없어 다음 날 08:47에 출발해요")],
        ),
        # 40분 기다리는 버스는 안내하지 않는다
        (datetime(2027, 1, 15, 9, 50, tzinfo=TOKYO), []),
    ],
)
def test_late_departure_notice(runtime, services, departure, expected):
    state = schedule_state()
    state.update(collect_transit_times_node(state, runtime))
    first = state["transit_legs"][0]
    state["transit_legs"][0] = first.model_copy(
        update={"transit": first.transit.model_copy(update={"departure_at": departure})},
    )
    state.update(build_daily_schedule_node(state))

    blocks = attach_schedule_notices_node(state)["daily_schedule"]

    assert notice_texts(blocks[0]) == expected
