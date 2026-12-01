"""C(시간표) 단계의 날짜별 교통 조회·시간표 노드."""

from datetime import datetime, time
from zoneinfo import ZoneInfo

from backend.graphs.nodes.daily_schedule import (
    build_daily_schedule_node,
    build_route_visits,
    ceil_to_10_minutes,
    collect_transit_times_node,
    get_move_skip_reason,
)
from backend.models.routes import (
    PlaceVisitDetails,
    RestaurantDetails,
    RestaurantOption,
    RouteOptimizationResult,
    SelectedMeal,
)
from backend.models.schedule import RouteVisit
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
        selected=RestaurantOption(restaurant=restaurant, distance_m=100), alternatives=[],
    )


def schedule_state() -> dict:
    stops = [route_place("pid-a", place_name="A"), route_place("pid-b", place_name="B")]
    return {
        # 09:05 시작은 10분 단위로 올려 09:10에 출발
        "daily_input": daily_input(stops, start_at=time(9, 5)),
        "place_details": {
            "pid-a": PlaceVisitDetails(stay_minutes=60, stay_reason="이유"),
            "pid-b": PlaceVisitDetails(stay_minutes=30, stay_reason="이유"),
        },
        "optimized_route": RouteOptimizationResult(ordered_place_ids=["pid-a", "pid-b"], reason="이유"),
        "selected_meals": [
            selected_meal("lunch", 1, "pid-a", time(12, 0), "1"),
            selected_meal("dinner", 2, "pid-b", time(18, 0), "2"),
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
    # A 관람 60분 뒤 식당에 바로 도착(이동 생략), 식사 60분 뒤 출발
    assert legs[1].scheduled_arrival_at.strftime("%H:%M") == "10:30"
    assert legs[1].next_departure_at.strftime("%H:%M") == "11:30"
    assert legs[-1].next_departure_at is None

    blocks = build_daily_schedule_node(state)["daily_schedule"]

    # 생략한 이동과 최종 도착지에는 블록을 만들지 않는다
    assert [block.type for block in blocks] == ["move", "visit", "meal", "move", "visit", "meal", "move"]
