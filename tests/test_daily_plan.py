"""B(동선 계획) 단계의 날짜별 계획 노드."""

import re
from datetime import date, time
from types import SimpleNamespace

import pytest

from backend.graphs.context import GraphContext
from backend.graphs.nodes.daily_plan import (
    build_restaurant_context,
    collect_opening_hours_node,
    collect_restaurant_candidates_node,
    get_required_meals,
    optimize_daily_route_node,
    select_opening_hours_for_date,
)
from backend.graphs.route_stage import run_daily_plan
from backend.models.routes import PlaceVisitDetails
from backend.services.llm import LlmValidationError
from tests.fakes import (
    WEEKDAYS,
    FakeLlm,
    build_fake_services,
    daily_input,
    route_optimization_response,
    route_place,
)

# 금요일. Google·DB 요일 번호는 5, 전날(목요일)은 4
FRIDAY = date(2027, 1, 15)


def test_select_opening_hours_for_travel_weekday():
    descriptions = [f"{day}: 오전 9:00~오후 5:00" for day in WEEKDAYS]

    assert select_opening_hours_for_date(descriptions, FRIDAY) == "금요일: 오전 9:00~오후 5:00"
    assert select_opening_hours_for_date(None, FRIDAY) is None
    assert select_opening_hours_for_date(["월요일: 휴무"], FRIDAY) is None


def test_collect_opening_hours_stores_description_and_intervals_for_travel_date(runtime):
    stop = route_place("pid-stop")

    result = collect_opening_hours_node({"daily_input": daily_input([stop], travel_date=FRIDAY)}, runtime)

    hours = result["place_opening_hours"]["pid-stop"]
    assert hours.opening_hours == "금요일: 오전 9:00~오후 9:00"
    assert hours.opening_intervals == [(540, 1260)]


def test_collect_restaurant_candidates_dedupes_places_and_builds_intervals(runtime, services):
    stop = route_place("pid-stop")

    result = collect_restaurant_candidates_node({"daily_input": daily_input([stop], travel_date=FRIDAY)}, runtime)

    # 출발지와 도착지가 같은 호텔이라 기준 장소는 2곳
    assert set(result["restaurant_candidates"]) == {"pid-hotel", "pid-stop"}
    assert [c.restaurant_id for c in result["restaurant_candidates"]["pid-stop"]] == ["1", "2", "3"]
    assert result["restaurant_details"]["1"].opening_intervals == [(660, 1320)]
    # 자동 배정이 넓혀 찾는 가장 큰 반경(3,000m)으로 식사 후보를 조회한다
    assert [query[2:] for query in services.restaurants.radius_queries] == [(3000, "meal"), (3000, "meal")]
    # 여행 날짜와 전날의 영업 구간을 함께 조회
    assert services.restaurants.hour_queries[-1][1] == [4, 5]


@pytest.mark.parametrize(
    ("start_at", "end_by", "expected"),
    [
        (time(9, 0), time(21, 0), ["lunch", "dinner"]),
        # 점심 시작 허용 시간대(11:00~13:00) 끝인 13:00 시작까지 점심 포함
        (time(13, 0), time(21, 0), ["lunch", "dinner"]),
        (time(13, 10), time(21, 0), ["dinner"]),
        # 저녁 시작 허용 시간대(17:00~19:00)와 겹치지 않으면 저녁 제외
        (time(9, 0), time(16, 50), ["lunch"]),
        (time(19, 30), time(21, 0), []),
    ],
)
def test_required_meals_follow_meal_start_windows(start_at, end_by, expected):
    assert get_required_meals(daily_input([], start_at=start_at, end_by=end_by)) == expected


def test_day_without_stops_and_meals_skips_planning(runtime, services):
    # 19:30 시작이라 식사가 없고 관광지도 없는 날
    result = run_daily_plan({"daily_input": daily_input([], start_at=time(19, 30))}, runtime, {})

    route = result["daily_plan_results"][0].optimized_route
    assert (route.ordered_place_ids, route.meal_plans, route.reason) == ([], [], "방문할 관광지와 식사가 없는 날")
    # 음식점 조회와 동선 최적화 LLM을 부르지 않는다
    assert services.restaurants.radius_queries == []
    assert services.llm.prompts["route_optimization"] == []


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
    with pytest.raises(LlmValidationError, match=r"방문·제외 목록에 관광지가 누락.*\(관광지 번호 1~2\)"):
        optimize_daily_route_node(optimize_state(runtime, [route_place("pid-a"), route_place("pid-b")]), runtime)


def test_optimize_daily_route_rejects_meal_outside_window_after_retries():
    def response(prompt):
        data = route_optimization_response(prompt)
        # 점심 시작 허용 시간은 11:00~13:00
        data["meal_plans"][0]["estimated_start_time"] = "13:30"
        return data

    runtime = optimize_with(response)
    with pytest.raises(LlmValidationError, match=r"점심: 식사 시작 시각\(13:30\)이 시작 허용 시간대\(11:00~13:00\)를 벗어났습니다"):
        optimize_daily_route_node(optimize_state(runtime, [route_place("pid-a")]), runtime)

    # 처음 질문과 재질문 2번
    assert len(runtime.context.services.llm.prompts["route_optimization"]) == 3


@pytest.mark.parametrize(
    ("meal_index", "after_visit_count", "anchor", "error"),
    [
        # 첫 관광지 전 점심인데 두 번째 관광지 근처에서 식당을 찾는다
        (0, 0, 2, "점심: 식사 검색 기준 장소 번호(2)는 식사 삽입 위치(0)의 바로 앞 장소(0) 또는 바로 뒤 장소(1)만 가능합니다."),
        # 마지막 관광지 뒤 저녁인데 첫 관광지 근처에서 식당을 찾는다
        (1, 2, 1, "저녁: 식사 검색 기준 장소 번호(1)는 식사 삽입 위치(2)의 바로 앞 장소(2) 또는 바로 뒤 장소(3)만 가능합니다."),
    ],
)
def test_optimize_daily_route_rejects_meal_anchor_away_from_meal(meal_index, after_visit_count, anchor, error):
    def response(prompt):
        data = route_optimization_response(prompt)
        data["meal_plans"][meal_index].update(after_visit_count=after_visit_count, anchor_place_number=anchor)
        return data

    runtime = optimize_with(response)
    with pytest.raises(LlmValidationError, match=re.escape(error)):
        optimize_daily_route_node(optimize_state(runtime, [route_place("pid-a"), route_place("pid-b")]), runtime)


def test_optimize_daily_route_accepts_anchor_right_after_meal():
    # 첫 관광지 전 점심은 첫 관광지, 마지막 관광지 뒤 저녁은 도착 장소(호텔) 근처에서 식당을 찾을 수 있다
    def response(prompt):
        data = route_optimization_response(prompt)
        data["meal_plans"][0].update(after_visit_count=0, anchor_place_number=1)
        data["meal_plans"][1].update(after_visit_count=2, anchor_place_number=3)
        return data

    runtime = optimize_with(response)
    state = optimize_state(runtime, [route_place("pid-a"), route_place("pid-b")])
    result = optimize_daily_route_node(state, runtime)["optimized_route"]

    assert [(meal.after_visit_count, meal.anchor_place_id) for meal in result.meal_plans] == [
        (0, "pid-a"), (2, "pid-hotel"),
    ]


def test_optimize_daily_route_uses_corrected_response_after_retry():
    def response(prompt):
        data = route_optimization_response(prompt)
        # 첫 응답만 저녁 시작을 허용 시간대(17:00~19:00) 밖에 둔다
        if "[이전 응답의 오류]" not in prompt:
            data["meal_plans"][1]["estimated_start_time"] = "19:30"
        return data

    runtime = optimize_with(response)
    result = optimize_daily_route_node(optimize_state(runtime, [route_place("pid-a")]), runtime)["optimized_route"]

    assert [meal.estimated_start_time for meal in result.meal_plans] == [time(12, 0), time(18, 0)]
    prompts = runtime.context.services.llm.prompts["route_optimization"]
    assert len(prompts) == 2
    assert "- 저녁: 식사 시작 시각(19:30)이 시작 허용 시간대(17:00~19:00)를 벗어났습니다." in prompts[1]
