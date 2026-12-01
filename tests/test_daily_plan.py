"""B(동선 계획) 단계의 날짜별 계획 노드."""

from datetime import date, time
from types import SimpleNamespace

import pytest

from backend.graphs.context import GraphContext
from backend.graphs.nodes.daily_plan import (
    build_opening_intervals,
    build_restaurant_context,
    collect_restaurant_candidates_node,
    optimize_daily_route_node,
    select_opening_hours_for_date,
    validate_meal_restaurant_candidates,
)
from backend.models.routes import MealPlan, PlaceVisitDetails, RestaurantCandidate, RestaurantDetails
from tests.fakes import (
    BASE_LAT,
    BASE_LNG,
    WEEKDAYS,
    FakeLlm,
    build_fake_services,
    daily_input,
    route_optimization_response,
    route_place,
)

# 금요일. Google·DB 요일 번호는 5, 전날(목요일)은 4
FRIDAY = date(2027, 1, 15)


def hours(day_of_week: int, open_time: str, close_time: str, offset: int = 0) -> dict:
    return {
        "day_of_week": day_of_week,
        "open_time": open_time,
        "close_time": close_time,
        "close_day_offset": offset,
    }


def test_opening_intervals_are_unknown_without_day_status():
    assert build_opening_intervals(None, [hours(5, "11:00:00", "14:00:00")], FRIDAY) is None
    assert build_opening_intervals("unknown", [], FRIDAY) is None


def test_opening_intervals_keep_break_time_and_merge_overlaps():
    rows = [
        hours(5, "11:00:00", "14:00:00"),
        hours(5, "13:30:00", "15:00:00"),
        hours(5, "17:00:00", "21:00:00"),
    ]

    assert build_opening_intervals("open", rows, FRIDAY) == [(660, 900), (1020, 1260)]


def test_opening_intervals_include_previous_day_after_midnight_even_if_closed():
    # 목요일 18:00 ~ 금요일 02:00 영업, 금요일 당일 시작 구간은 없음
    rows = [hours(4, "18:00:00", "02:00:00", offset=1)]

    assert build_opening_intervals("closed", rows, FRIDAY) == [(0, 120)]


def test_opening_intervals_ignore_previous_day_closing_before_midnight():
    assert build_opening_intervals("open", [hours(4, "11:00:00", "22:00:00")], FRIDAY) == []


def test_select_opening_hours_for_travel_weekday():
    descriptions = [f"{day}: 오전 9:00~오후 5:00" for day in WEEKDAYS]

    assert select_opening_hours_for_date(descriptions, FRIDAY) == "금요일: 오전 9:00~오후 5:00"
    assert select_opening_hours_for_date(None, FRIDAY) is None
    assert select_opening_hours_for_date(["월요일: 휴무"], FRIDAY) is None


def test_collect_restaurant_candidates_dedupes_places_and_builds_intervals(runtime, services):
    stop = route_place("pid-stop")

    result = collect_restaurant_candidates_node({"daily_input": daily_input([stop], travel_date=FRIDAY)}, runtime)

    # 출발지와 도착지가 같은 호텔이라 기준 장소는 2곳
    assert set(result["restaurant_candidates"]) == {"pid-hotel", "pid-stop"}
    assert [c.restaurant_id for c in result["restaurant_candidates"]["pid-stop"]] == ["1", "2", "3"]
    assert result["restaurant_details"]["1"].opening_intervals == [(660, 1320)]
    # 여행 날짜와 전날의 영업 구간을 함께 조회
    assert services.restaurants.hour_queries[-1][1] == [4, 5]


def test_validate_meal_candidates_requires_open_restaurant_for_whole_meal():
    state = {
        "restaurant_candidates": {"pid-stop": [RestaurantCandidate(restaurant_id="1", distance_m=100)]},
        "restaurant_details": {"1": RestaurantDetails(
            restaurant_id="1", google_place_id="g-1", name="식당", latitude=BASE_LAT,
            longitude=BASE_LNG, address="주소", opening_intervals=[(660, 840)],
        )},
    }
    lunch = MealPlan(
        meal_type="lunch", after_visit_count=0, anchor_place_id="pid-stop",
        estimated_start_time=time(12, 0), duration_minutes=60,
    )

    # 12:00~13:00은 11:00~14:00 영업 안
    validate_meal_restaurant_candidates(state, [lunch])

    # 13:30~14:30은 영업 종료(14:00)를 넘음
    with pytest.raises(ValueError, match="영업하는 후보가 없습니다"):
        validate_meal_restaurant_candidates(
            state, [lunch.model_copy(update={"estimated_start_time": time(13, 30)})],
        )


def optimize_state(runtime, stops: list) -> dict:
    plan_input = daily_input(stops, travel_date=FRIDAY)
    state = {
        "daily_input": plan_input,
        "place_details": {
            stop.place_id: PlaceVisitDetails(stay_minutes=60, stay_reason="이유")
            for stop in stops
        },
    }
    state.update(collect_restaurant_candidates_node({"daily_input": plan_input}, runtime))
    return state


def test_restaurant_context_counts_by_radius_and_start_time(runtime):
    stop = route_place("pid-a")

    text = build_restaurant_context(optimize_state(runtime, [stop]), {1: stop}, 90, ["lunch"])

    assert "[반경 500m] 음식점 2곳 (영업시간 확인 2곳, 미확인 0곳)" in text
    assert "[반경 1,000m] 음식점 3곳 (영업시간 확인 3곳, 미확인 0곳)" in text
    # 11:00~22:00 영업이므로 점심 시작 시각마다 반경 안의 모든 음식점에서 식사 가능
    assert "점심 시작 시각별 식사 가능: 11:00 2곳 | 11:30 2곳 | 12:00 2곳 | 12:30 2곳 | 13:00 2곳" in text


def test_optimize_daily_route_converts_numbers_to_place_ids(runtime, services):
    stops = [route_place("pid-a"), route_place("pid-b")]

    result = optimize_daily_route_node(optimize_state(runtime, stops), runtime)["optimized_route"]

    assert result.ordered_place_ids == ["pid-a", "pid-b"]
    assert [
        (meal.meal_type, meal.anchor_place_id, meal.estimated_start_time, meal.duration_minutes)
        for meal in result.meal_plans
    ] == [
        ("lunch", "pid-a", time(12, 0), 90),
        ("dinner", "pid-b", time(18, 0), 90),
    ]
    assert "관광지 번호: 2" in services.llm.prompts["route_optimization"][0]


def optimize_with(response) -> SimpleNamespace:
    return SimpleNamespace(context=GraphContext(
        services=build_fake_services(llm=FakeLlm({"route_optimization": response})),
    ))


def test_optimize_daily_route_rejects_missing_stop():
    def response(prompt):
        data = route_optimization_response(prompt)
        data["ordered_stop_numbers"] = [1]
        return data

    runtime = optimize_with(response)
    with pytest.raises(ValueError, match="방문·제외 목록에 관광지가 누락"):
        optimize_daily_route_node(optimize_state(runtime, [route_place("pid-a"), route_place("pid-b")]), runtime)


def test_optimize_daily_route_rejects_meal_outside_window():
    def response(prompt):
        data = route_optimization_response(prompt)
        # 점심 시작 허용 시간은 11:00~13:00
        data["meal_plans"][0]["estimated_start_time"] = "13:30"
        return data

    runtime = optimize_with(response)
    with pytest.raises(ValueError, match="식사 시작 시각이 허용 시간대를 벗어났습니다"):
        optimize_daily_route_node(optimize_state(runtime, [route_place("pid-a")]), runtime)
