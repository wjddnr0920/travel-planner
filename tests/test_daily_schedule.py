"""C(시간표) 단계의 날짜별 교통 조회·시간표 노드."""

from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import pytest

from backend.graphs.nodes.daily_schedule import (
    attach_schedule_notices_node,
    build_daily_schedule_node,
    build_route_visits,
    ceil_to_10_minutes,
    collect_transit_times_node,
    get_move_skip_reason,
    get_wait_minutes,
    opening_notices,
)
from backend.models.routes import (
    DailyRouteInput,
    PlaceVisitDetails,
    RestaurantDetails,
    RestaurantOption,
    RouteOptimizationResult,
    RoutePlace,
    SelectedMeal,
)
from backend.models.schedule import RouteVisit
from backend.services.transit import build_directions_url
from tests.fakes import BASE_LAT, BASE_LNG, daily_input, route_place

TOKYO = ZoneInfo("Asia/Tokyo")


def test_ceil_to_10_minutes():
    def at(hour, minute, second=0):
        return datetime(2027, 1, 15, hour, minute, second, tzinfo=TOKYO)

    assert ceil_to_10_minutes(at(10, 0)) == at(10, 0)
    assert ceil_to_10_minutes(at(10, 1)) == at(10, 10)
    assert ceil_to_10_minutes(at(10, 59, 30)) == at(11, 0)


def visit(place_id: str, activity_type: str, anchor: str | None = None) -> RouteVisit:
    is_meal = activity_type == "meal"
    return RouteVisit(
        place=route_place(place_id),
        activity_type=activity_type,
        anchor_place_id=anchor,
        restaurant_id="1" if is_meal else None,
        meal_type="lunch" if is_meal else None,
    )


def test_move_is_skipped_only_between_anchor_and_its_restaurant():
    assert get_move_skip_reason(visit("a", "visit"), visit("a", "end")) == "동일 장소이므로 이동 없음"
    assert get_move_skip_reason(visit("a", "visit"), visit("r", "meal", anchor="a")) == "기준 장소에서 주변 음식점까지 이동 생략"
    assert get_move_skip_reason(visit("r", "meal", anchor="b"), visit("b", "visit")) == "주변 음식점에서 기준 장소까지 이동 생략"
    assert get_move_skip_reason(visit("a", "visit"), visit("r", "meal", anchor="b")) is None


def selected_meal(meal_type: str, after_visit_count: int, anchor: str, start: time, restaurant_id: str) -> SelectedMeal:
    restaurant = RestaurantDetails(
        restaurant_id=restaurant_id, google_place_id=f"g-{restaurant_id}", name=f"식당 {restaurant_id}",
        latitude=BASE_LAT, longitude=BASE_LNG, address="주소", opening_intervals=[(600, 1320)],
    )
    return SelectedMeal(
        meal_type=meal_type, after_visit_count=after_visit_count, anchor_place_id=anchor,
        estimated_start_time=start, duration_minutes=60, restaurant_id=restaurant_id,
        selected=RestaurantOption(restaurant=restaurant, distance_m=100),
    )


def schedule_state() -> dict:
    stops = [route_place("pid-a", place_name="A"), route_place("pid-b", place_name="B")]
    return {
        # 09:05 시작은 10분 단위로 올려 09:10에 출발
        "daily_input": daily_input(stops, start_at=time(9, 5)),
        "place_details": {
            "pid-a": PlaceVisitDetails(stay_minutes=150, stay_reason="이유"),
            "pid-b": PlaceVisitDetails(stay_minutes=270, stay_reason="이유"),
        },
        "optimized_route": RouteOptimizationResult(ordered_place_ids=["pid-a", "pid-b"], reason="이유"),
        # 식당에 도착하는 시각(12:00, 17:50)이 계획 시각과 같아 기다리지 않는다
        "selected_meals": [
            selected_meal("lunch", 1, "pid-a", time(12, 0), "1"),
            selected_meal("dinner", 2, "pid-b", time(17, 50), "2"),
        ],
    }


def test_route_visits_insert_meals_after_visit_count():
    visits = build_route_visits(schedule_state())

    assert [(item.activity_type, item.place.place_id) for item in visits] == [
        ("start", "pid-hotel"),
        ("visit", "pid-a"),
        ("meal", "g-1"),
        ("visit", "pid-b"),
        ("meal", "g-2"),
        ("end", "pid-hotel"),
    ]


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


def test_meal_without_restaurant_stays_at_anchor_place(runtime, services):
    state = schedule_state()
    # 점심 후보가 없어 식당 없이 A 주변에서 식사한다
    lunch = state["selected_meals"][0]
    state["selected_meals"][0] = lunch.model_copy(update={"restaurant_id": None, "selected": None})

    visits = build_route_visits(state)
    assert [(item.activity_type, item.place.place_id) for item in visits][1:3] == [
        ("visit", "pid-a"),
        ("meal", "pid-a"),
    ]

    state.update(collect_transit_times_node(state, runtime))
    # A에서 그대로 식사하므로 A→점심 이동은 생략된다
    assert state["transit_legs"][1].move_skipped

    meal_block = build_daily_schedule_node(state)["daily_schedule"][2]
    assert (meal_block.title, meal_block.description, meal_block.place_id, meal_block.restaurant_id) == (
        "점심: 추천 식당 없음", "A 주변에서 점심 식사", "pid-a", None,
    )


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


def test_restaurant_chosen_on_map_keeps_its_name_without_db_id(runtime, services):
    state = schedule_state()
    # 점심 식당을 지도에서 직접 지정해 DB 음식점 ID가 없다
    lunch = state["selected_meals"][0]
    custom = RestaurantDetails(
        restaurant_id=None, google_place_id="pid-custom", name="직접 고른 식당",
        latitude=BASE_LAT, longitude=BASE_LNG, address="주소",
    )
    state["selected_meals"][0] = lunch.model_copy(
        update={"restaurant_id": None, "selected": RestaurantOption(restaurant=custom, distance_m=0), "pinned": True},
    )

    state.update(collect_transit_times_node(state, runtime))

    meal_block = build_daily_schedule_node(state)["daily_schedule"][2]
    assert (meal_block.title, meal_block.place_id, meal_block.restaurant_id) == (
        "점심: 직접 고른 식당", "pid-custom", None,
    )


def move_only_state(daily_input: DailyRouteInput) -> dict:
    return {
        "daily_input": daily_input,
        "place_details": {},
        "optimized_route": RouteOptimizationResult(ordered_place_ids=[], reason="이동만 하는 날"),
        "selected_meals": [],
    }


def move_only_input(day: int, start: RoutePlace, end: RoutePlace, start_at: datetime, end_by: datetime) -> DailyRouteInput:
    return DailyRouteInput(
        day=day, travel_date=date(2027, 1, 14 + day), pace="널널", start_at=start_at, end_by=end_by,
        end_time_is_strict=(day == 3), move_only=True, city_order=[], start=start, stops=[], end=end,
    )


HOTEL = route_place("pid-hotel", "hotel", place_name="호텔")
# 호텔(도톤보리 부근)에서 직선거리 약 36km. 직선거리 추정은 대중교통 62분
AIRPORT = route_place("pid-kix", "airport", place_name="간사이 국제공항", latitude=34.4320, longitude=135.2304)


def test_arrival_move_only_day_departs_after_midnight(runtime, services):
    # 23:30 입국이라 다음 날 00:30에 공항을 출발한다
    state = move_only_state(move_only_input(
        1, AIRPORT, HOTEL, start_at=datetime(2027, 1, 16, 0, 30), end_by=datetime(2027, 1, 15, 21, 0),
    ))

    legs = collect_transit_times_node(state, runtime)["transit_legs"]

    assert [(leg.origin.place.place_id, leg.destination.place.place_id) for leg in legs] == [("pid-kix", "pid-hotel")]
    assert legs[0].requested_departure_at == datetime(2027, 1, 16, 0, 30, tzinfo=TOKYO)


def test_departure_move_only_day_leaves_hotel_before_airport_deadline(runtime, services):
    # 10:30 출국이라 08:30까지 공항에 도착해야 한다
    state = move_only_state(move_only_input(
        3, HOTEL, AIRPORT, start_at=datetime(2027, 1, 17, 9, 0), end_by=datetime(2027, 1, 17, 8, 30),
    ))

    legs = collect_transit_times_node(state, runtime)["transit_legs"]

    # 08:30에서 추정 62분과 여유 30분을 뺀 06:58을 10분 단위로 내려 06:50에 출발
    assert legs[0].requested_departure_at == datetime(2027, 1, 17, 6, 50, tzinfo=TOKYO)
    assert [block.type for block in build_daily_schedule_node({**state, "transit_legs": legs})["daily_schedule"]] == [
        "move",
    ]


def test_early_meal_waits_until_planned_time(runtime, services):
    state = schedule_state()
    # A를 12:00에 다 봤는데 점심 계획은 12:40이라 40분 기다린다
    lunch = state["selected_meals"][0]
    state["selected_meals"][0] = lunch.model_copy(update={"estimated_start_time": time(12, 40)})

    state.update(collect_transit_times_node(state, runtime))

    lunch_leg = state["transit_legs"][1]
    assert (lunch_leg.scheduled_arrival_at.strftime("%H:%M"), lunch_leg.wait_minutes) == ("12:00", 40)
    assert lunch_leg.next_departure_at.strftime("%H:%M") == "13:40"

    blocks = build_daily_schedule_node(state)["daily_schedule"]
    wait, meal = blocks[2], blocks[3]
    assert (wait.type, wait.title, wait.description, wait.minutes) == ("wait", "여유 시간", "점심 시각까지", 40)
    assert (wait.start_at.strftime("%H:%M"), wait.end_at.strftime("%H:%M")) == ("12:00", "12:40")
    assert (meal.type, meal.start_at.strftime("%H:%M")) == ("meal", "12:40")


def test_meal_planned_much_later_waits_only_until_meal_window(runtime, services):
    state = schedule_state()
    # A를 60분만 보면 10:30에 식당에 도착한다. 계획 12:00까지는 90분이라 점심 시간대 시작 11:00까지만 기다린다
    state["place_details"]["pid-a"] = PlaceVisitDetails(stay_minutes=60, stay_reason="이유")

    state.update(collect_transit_times_node(state, runtime))

    lunch_leg = state["transit_legs"][1]
    assert (lunch_leg.scheduled_arrival_at.strftime("%H:%M"), lunch_leg.wait_minutes) == ("10:30", 30)
    assert lunch_leg.next_departure_at.strftime("%H:%M") == "12:00"


def test_visit_before_opening_waits_until_open(runtime, services):
    state = schedule_state()
    # A는 10:00에 열어 09:30에 도착하면 30분 기다린다
    state["place_details"]["pid-a"] = PlaceVisitDetails(
        stay_minutes=150, stay_reason="이유", opening_intervals=[(600, 1080)],
    )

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
    state = schedule_state()
    state["place_details"]["pid-a"] = PlaceVisitDetails(
        stay_minutes=60, stay_reason="이유", opening_intervals=intervals,
    )
    arrival_at = datetime.combine(state["daily_input"].travel_date, arrival, tzinfo=TOKYO)

    assert get_wait_minutes(state, visit("pid-a", "visit"), arrival_at) == expected


def noticed_schedule(state: dict, runtime) -> list:
    state.update(collect_transit_times_node(state, runtime))
    state.update(build_daily_schedule_node(state))
    return attach_schedule_notices_node(state)["daily_schedule"]


def notice_texts(block) -> list[tuple[str, str, str]]:
    return [(notice.kind, notice.level, notice.message) for notice in block.notices]


@pytest.mark.parametrize(
    ("intervals", "start", "end", "expected"),
    [
        (None, 600, 660, [("hours_unknown", "check", "영업시간을 확인하지 못했어요")]),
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
    state["place_details"]["pid-a"] = PlaceVisitDetails(
        stay_minutes=150, stay_reason="이유", opening_intervals=[(540, 690)],
    )
    state["place_details"]["pid-b"] = PlaceVisitDetails(
        stay_minutes=270, stay_reason="이유", opening_intervals=[(540, 600)],
    )

    blocks = noticed_schedule(state, runtime)

    visit_a, visit_b = [block for block in blocks if block.type == "visit"]
    assert notice_texts(visit_a) == [("closes_during", "notice", "11:30에 문을 닫아 30분 넘어요")]
    assert visit_a.notices[0].over_minutes == 30
    assert notice_texts(visit_b) == [("closed_on_arrival", "notice", "도착했을 때 영업하지 않아요")]


def test_meal_notices_for_late_start_and_closing(runtime, services):
    state = schedule_state()
    # A를 230분 보면 13:20에 점심을 시작한다. 점심 식당은 14:00에 닫는다
    state["place_details"]["pid-a"] = PlaceVisitDetails(stay_minutes=230, stay_reason="이유")
    lunch = state["selected_meals"][0]
    restaurant = lunch.selected.restaurant.model_copy(update={"opening_intervals": [(600, 840)]})
    state["selected_meals"][0] = lunch.model_copy(
        update={"selected": lunch.selected.model_copy(update={"restaurant": restaurant})},
    )

    blocks = noticed_schedule(state, runtime)

    lunch_block, dinner_block = [block for block in blocks if block.type == "meal"]
    assert lunch_block.start_at.strftime("%H:%M") == "13:20"
    assert notice_texts(lunch_block) == [
        ("closes_during", "notice", "14:00에 문을 닫아 20분 넘어요"),
        ("late_meal", "notice", "점심이 13:00보다 20분 늦게 시작해요"),
    ]
    # 점심이 밀려 저녁도 19:10에 시작한다
    assert notice_texts(dinner_block) == [("late_meal", "notice", "저녁이 19:00보다 10분 늦게 시작해요")]


def test_check_notices_for_uncertain_information(runtime, services):
    state = schedule_state()
    # 점심은 추천 식당이 없고, 저녁은 지도에서 고른 식당이라 영업시간을 모른다
    lunch, dinner = state["selected_meals"]
    custom = RestaurantDetails(
        restaurant_id=None, google_place_id="pid-custom", name="직접 고른 식당",
        latitude=BASE_LAT, longitude=BASE_LNG, address="주소",
    )
    state["selected_meals"] = [
        lunch.model_copy(update={"restaurant_id": None, "selected": None}),
        dinner.model_copy(
            update={"restaurant_id": None, "selected": RestaurantOption(restaurant=custom, distance_m=0), "pinned": True},
        ),
    ]
    state.update(collect_transit_times_node(state, runtime))
    # 첫 구간은 조회에 실패해 추정값을 썼다
    first = state["transit_legs"][0]
    state["transit_legs"][0] = first.model_copy(update={"transit": first.transit.model_copy(update={"is_estimated": True})})
    state.update(build_daily_schedule_node(state))

    blocks = attach_schedule_notices_node(state)["daily_schedule"]

    unknown = ("hours_unknown", "check", "영업시간을 확인하지 못했어요")
    assert notice_texts(blocks[0]) == [("estimated_move", "check", "이동 시간은 추정값이에요")]
    assert [notice_texts(block) for block in blocks if block.type == "visit"] == [[unknown], [unknown]]
    lunch_block, dinner_block = [block for block in blocks if block.type == "meal"]
    assert notice_texts(lunch_block) == [("no_restaurant", "check", "추천 식당이 없어요")]
    assert notice_texts(dinner_block) == [unknown]


def test_airport_deadline_notice_on_departure_day(runtime, services):
    # 06:50에 숙소를 나섰지만 실제로 120분이 걸려 08:50에 공항에 도착한다
    services.transit.minutes = 120
    state = move_only_state(move_only_input(
        3, HOTEL, AIRPORT, start_at=datetime(2027, 1, 17, 9, 0), end_by=datetime(2027, 1, 17, 8, 30),
    ))

    blocks = noticed_schedule(state, runtime)

    assert notice_texts(blocks[0]) == [("airport_deadline", "notice", "공항 도착 마감 08:30보다 20분 늦어요")]
    assert blocks[0].notices[0].over_minutes == 20


def test_airport_deadline_notice_on_previous_date(runtime, services):
    # 00:30 출국이라 공항 도착 마감이 여행 날짜의 전날 22:30이다.
    # 전날 20:50에 숙소를 나섰지만 실제로 120분이 걸려 22:50에 공항에 도착한다
    services.transit.minutes = 120
    state = move_only_state(move_only_input(
        3, HOTEL, AIRPORT, start_at=datetime(2027, 1, 17, 9, 0), end_by=datetime(2027, 1, 16, 22, 30),
    ))

    blocks = noticed_schedule(state, runtime)

    assert blocks[0].start_at == datetime(2027, 1, 16, 20, 50, tzinfo=TOKYO)
    assert notice_texts(blocks[0]) == [("airport_deadline", "notice", "공항 도착 마감 전날 22:30보다 20분 늦어요")]


def test_airport_deadline_notice_on_airport_meal(runtime, services):
    # 21:00 출국이라 19:00까지 공항에 도착해야 한다. 저녁은 공항에서 약 170m 떨어진 터미널 식당이라
    # 식당 → 공항 이동을 생략하고, 18:10~19:10 식사가 끝나는 시각이 공항 도착이다
    state = schedule_state()
    state["daily_input"] = state["daily_input"].model_copy(
        update={"end": AIRPORT, "end_by": datetime(2027, 1, 15, 19, 0), "end_time_is_strict": True},
    )
    dinner = state["selected_meals"][1]
    terminal = dinner.selected.restaurant.model_copy(update={"latitude": 34.4335, "longitude": 135.2304})
    state["selected_meals"][1] = dinner.model_copy(
        update={"anchor_place_id": "pid-kix", "selected": dinner.selected.model_copy(update={"restaurant": terminal})},
    )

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
