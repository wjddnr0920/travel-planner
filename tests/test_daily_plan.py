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
from backend.graphs.nodes.daily_inputs import build_daily_route_inputs_node
from backend.graphs.route_stage import run_daily_plan
from backend.models.places import ArrivalAirportInfo, DayPlaces, DepartureAirportInfo, HotelInfo, TripPlace
from backend.models.routes import FixedMeal, PlaceVisitDetails
from backend.services.llm import LlmValidationError
from tests.fakes import (
    BASE_LAT,
    BASE_LNG,
    WEEKDAYS,
    FakeLlm,
    FakeRestaurants,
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


@pytest.mark.parametrize(
    ("end_by", "pace", "expected"),
    [
        # 13:00 출국(11:00 공항 도착 마감)은 가장 이른 11:00에 점심을 시작해도 마감 뒤에 끝나 끼니가 없다
        (time(11, 0), "빼곡", []),
        # 14:00 출국(12:00 마감)은 빼곡(60분)이면 점심이 마감에 맞춰 끝나고, 널널(90분)이면 마감을 넘긴다
        (time(12, 0), "빼곡", ["lunch"]),
        (time(12, 0), "널널", []),
        # 20:00 출국(18:00 마감)은 17:00 저녁이 빼곡이면 마감에 맞춰 끝나고, 널널이면 마감을 넘긴다
        (time(18, 0), "빼곡", ["lunch", "dinner"]),
        (time(18, 0), "널널", ["lunch"]),
    ],
)
def test_required_meals_on_departure_day_end_before_deadline(end_by, pace, expected):
    plan_input = daily_input([], end_by=end_by, end_time_is_strict=True, pace=pace)
    assert get_required_meals(plan_input) == expected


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


def trip_place(place_id: str, kind: str = "attraction", **fields) -> TripPlace:
    # 장소 문서의 장소
    return TripPlace(
        place_id=place_id, place_name=place_id, latitude=BASE_LAT, longitude=BASE_LNG,
        address=f"주소 {place_id}", kind=kind, planned_activity="", **fields,
    )


def anchor_info(model, place_id: str):
    return model(place_name=place_id, place_id=place_id, latitude=BASE_LAT, longitude=BASE_LNG, address="주소")


def test_manual_daily_inputs_split_visits_and_fixed_meals():
    state = {
        "manual": True,
        "entry_date": FRIDAY, "entry_time": time(10, 0),
        "departure_date": date(2027, 1, 17), "departure_time": time(22, 0),
        "pace": "빼곡", "daily_start_time": time(9, 0), "daily_end_time": time(23, 59),
        "day_places": [
            DayPlaces(day=1, places=[
                trip_place("pid-a"),
                trip_place("pid-cafe", "cafe"),
                trip_place("pid-r1", "restaurant", restaurant_id="1", category="라멘"),
            ]),
            DayPlaces(day=2, places=[trip_place("pid-bar", "bar"), trip_place("pid-r2", "restaurant")]),
            DayPlaces(day=3, places=[trip_place("pid-r3", "restaurant")]),
        ],
        "hotel_info": anchor_info(HotelInfo, "pid-hotel"),
        "arrival_airport_info": anchor_info(ArrivalAirportInfo, "pid-kix"),
        "departure_airport_info": anchor_info(DepartureAirportInfo, "pid-kix"),
        "days": [1, 2, 3],
        "kept_assigned_plans": [],
        "replaced_assigned_plans": [],
    }

    inputs = build_daily_route_inputs_node(state)["daily_route_inputs"]

    # 방문할 곳은 관광지와 카페·바이고 모두 요청 장소로 다룬다. 식당은 고정 끼니로 넘기고,
    # 어느 장소 옆에서 먹을지는 동선 최적화가 식당 위치를 보고 정한다
    assert [[stop.place_id for stop in day.stops] for day in inputs] == [["pid-a", "pid-cafe"], ["pid-bar"], []]
    assert all(day.user_chosen_stops for day in inputs)
    assert [[(meal.place.place_id, meal.restaurant_id, meal.category) for meal in day.fixed_meals] for day in inputs] == [
        [("pid-r1", "1", "라멘")], [("pid-r2", None, None)], [("pid-r3", None, None)],
    ]


def fixed_meal(place_id: str, restaurant_id: str | None = None, dlat: float = 0.0) -> FixedMeal:
    # 기준점에서 북쪽으로 dlat도 떨어진 고정 끼니 식당
    return FixedMeal(
        place=route_place(place_id, "restaurant", place_name=f"고른 {place_id}", latitude=BASE_LAT + dlat),
        restaurant_id=restaurant_id, category=None,
    )


def fixed_state(runtime, fixed_meals: list[FixedMeal]) -> dict:
    # 관광지 둘(기준점의 pid-a, 북쪽으로 약 1.1km 떨어진 pid-b)과 고정 끼니가 있는 직접 일정의 하루
    stops = [route_place("pid-a"), route_place("pid-b", latitude=BASE_LAT + 0.01)]
    plan_input = daily_input(stops, travel_date=FRIDAY).model_copy(
        update={"user_chosen_stops": True, "fixed_meals": fixed_meals},
    )
    state = {
        "daily_input": plan_input,
        "place_details": {stop.place_id: PlaceVisitDetails(stay_minutes=60, stay_reason="이유") for stop in stops},
    }
    state.update(collect_restaurant_candidates_node({"daily_input": plan_input}, runtime))
    return state


def test_optimize_daily_route_places_fixed_meal(runtime, services):
    # pid-b 바로 옆 식당. 가짜 응답은 이 식사를 점심 자리(pid-a 뒤, pid-b 앞)에 두고 기준 장소를 pid-a로 적는다
    state = fixed_state(runtime, [fixed_meal("g-1", "1", dlat=0.01)])
    result = optimize_daily_route_node(state, runtime)["optimized_route"]

    # 고정 식사는 앞뒤 장소 중 식당에서 더 가까운 pid-b를 기준 장소로 두고 식당을 적어 두며, 나머지 식사는 빈 끼니다
    assert [(meal.meal_type, meal.anchor_place_id, meal.fixed_place_id) for meal in result.meal_plans] == [
        ("lunch", "pid-b", "g-1"), ("dinner", "pid-b", None),
    ]
    # 지시문에는 미리 정한 장소 없이 식당 좌표와 그날 영업시간을 준다
    prompt = services.llm.prompts["route_optimization"][0]
    assert "사용자 요청 장소: 예" in prompt and "사용자 요청 장소: 아니오" not in prompt
    assert f"고정 식사 번호: 1\n식당명: 고른 g-1\n좌표: {BASE_LAT + 0.01}, {BASE_LNG}\n그날 영업시간: 11:00~22:00" in prompt


def test_optimize_daily_route_without_fixed_meals_keeps_ai_prompt(runtime, services):
    # AI 계획(고정 끼니 없음, 요청 장소가 아닌 관광지)은 지시문이 그대로다
    optimize_daily_route_node(optimize_state(runtime, [route_place("pid-a")]), runtime)

    prompt = services.llm.prompts["route_optimization"][0]
    assert "사용자 요청 장소: 아니오" in prompt and "[고정 식사]" not in prompt


def test_optimize_daily_route_rejects_unused_fixed_meal():
    # 고정 식당을 어느 식사에도 쓰지 않았다
    def response(prompt):
        data = route_optimization_response(prompt)
        data["meal_plans"][0]["fixed_meal_number"] = None
        return data

    runtime = optimize_with(response)
    error = "고정 식사 1(고른 g-1)는 점심·저녁 중 한 식사에 정확히 한 번 넣어야 합니다(지금 0번)."
    with pytest.raises(LlmValidationError, match=re.escape(error)):
        optimize_daily_route_node(fixed_state(runtime, [fixed_meal("g-1", "1")]), runtime)


def test_optimize_daily_route_rejects_fixed_meal_when_closed():
    # 고정 식당이 17:00에 열어 12:00부터 90분 점심에는 영업하지 않는다
    runtime = SimpleNamespace(context=GraphContext(
        services=build_fake_services(restaurants=FakeRestaurants(open_time="17:00:00")),
    ))
    error = "점심: 고정 식사 1(고른 g-1)는 12:00부터 90분 동안 영업하지 않습니다(그날 영업시간: 17:00~22:00)."

    with pytest.raises(LlmValidationError, match=re.escape(error)):
        optimize_daily_route_node(fixed_state(runtime, [fixed_meal("g-1", "1")]), runtime)


def test_fixed_meal_without_db_restaurant_has_unknown_hours(runtime, services):
    # 지도·검색으로 고른 식당은 DB에 없어 영업시간을 모른다(영업 여부로 막지 않는다)
    state = fixed_state(runtime, [fixed_meal("pid-map")])

    assert state["fixed_restaurants"]["pid-map"].opening_intervals is None
    optimize_daily_route_node(state, runtime)
    assert "그날 영업시간: 미확인" in services.llm.prompts["route_optimization"][0]
