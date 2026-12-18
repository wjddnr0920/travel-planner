"""B(동선 계획) 단계의 날짜별 계획 노드."""

import re
from datetime import date, time
from types import SimpleNamespace

import pytest

from backend.graphs.context import GraphContext
from backend.graphs.nodes.daily_inputs import build_daily_route_inputs_node
from backend.graphs.nodes.daily_plan import (
    build_restaurant_context,
    collect_opening_hours_node,
    collect_restaurant_candidates_node,
    collect_stay_times_node,
    optimize_daily_route_node,
    select_opening_hours_for_date,
)
from backend.graphs.route_stage import run_daily_plan
from backend.models.itinerary import ExcludedStop, Itinerary
from backend.models.places import ArrivalAirportInfo, DepartureAirportInfo, HotelInfo
from backend.models.routes import FixedMeal, PlaceVisitDetails
from backend.models.trip_input import TripSettings
from backend.services.llm import LlmValidationError
from tests.fakes import (
    BASE_LAT,
    BASE_LNG,
    WEEKDAYS,
    FakeLlm,
    FakeRestaurants,
    build_fake_services,
    daily_input,
    itinerary_day,
    meal_stop,
    route_optimization_response,
    route_place,
    route_stop,
    visit_stop,
)

# 금요일. Google·DB 요일 번호는 5, 전날(목요일)은 4
FRIDAY = date(2027, 1, 15)


def test_select_opening_hours_for_travel_weekday():
    descriptions = [f"{day}: 오전 9:00~오후 5:00" for day in WEEKDAYS]

    assert select_opening_hours_for_date(descriptions, FRIDAY) == "금요일: 오전 9:00~오후 5:00"
    assert select_opening_hours_for_date(None, FRIDAY) is None
    assert select_opening_hours_for_date(["월요일: 휴무"], FRIDAY) is None


def collect_hours(stops: list, runtime, known: dict | None = None) -> dict:
    return collect_opening_hours_node(
        {"daily_input": daily_input(stops, travel_date=FRIDAY), "opening_hours": known or {}}, runtime,
    )


def test_collect_opening_hours_gives_text_for_travel_date_and_keeps_original(runtime, services):
    result = collect_hours([route_stop("pid-stop")], runtime)

    assert result["opening_texts"] == {"pid-stop": "금요일: 오전 9:00~오후 9:00"}
    # 조회한 원본은 여행 문서에 남겨 다시 조회하지 않는다
    assert set(result["opening_hours"]) == {"pid-stop"}
    assert set(result["opening_hours"]["pid-stop"]) == {"periods", "weekdayDescriptions"}


def test_collect_opening_hours_does_not_look_up_known_places_again(runtime, services):
    known = {"pid-known": {"weekdayDescriptions": ["금요일: 휴무"]}}

    result = collect_hours([route_stop("pid-known"), route_stop("pid-new")], runtime, known)

    assert result["opening_texts"] == {"pid-known": "금요일: 휴무", "pid-new": "금요일: 오전 9:00~오후 9:00"}
    assert services.places.hour_lookups == ["pid-new"]
    assert set(result["opening_hours"]) == {"pid-new"}


def test_collect_opening_hours_reads_db_cafe_from_db(runtime, services):
    services.restaurants.unknown_ids = frozenset({"2"})
    stops = [
        route_stop("g-1", restaurant_id="1"),
        # 영업시간 미확인, DB에서 더는 찾을 수 없는 곳(폐업 등)
        route_stop("g-2", restaurant_id="2"),
        route_stop("g-9", restaurant_id="9"),
    ]

    result = collect_hours(stops, runtime)

    assert result["opening_texts"] == {"g-1": "11:00~22:00", "g-2": None, "g-9": None}
    assert (services.places.hour_lookups, result["opening_hours"]) == ([], {})


def test_collect_stay_times_researches_only_undecided_places(runtime, services):
    # 직접 고쳤거나 전에 조사한 시간(30분)은 그대로 쓰고, 정하지 않은 곳만 조사해 10분 단위로 올린다
    stops = [route_stop("pid-a", stay_minutes=30), route_stop("pid-b")]

    stay_times = collect_stay_times_node({"daily_input": daily_input(stops)}, runtime)["stay_times"]

    assert {place_id: stay.stay_minutes for place_id, stay in stay_times.items()} == {"pid-a": 30, "pid-b": 50}
    [prompt] = services.stay_time.prompts
    assert "pid-b" in prompt and "pid-a" not in prompt


def test_collect_stay_times_skips_research_when_every_place_is_decided(runtime, services):
    stops = [route_stop("pid-a", stay_minutes=30)]

    assert set(collect_stay_times_node({"daily_input": daily_input(stops)}, runtime)["stay_times"]) == {"pid-a"}
    assert services.stay_time.prompts == []


def test_collect_restaurant_candidates_dedupes_places_and_builds_intervals(runtime, services):
    stop = route_stop("pid-stop")

    result = collect_restaurant_candidates_node(
        {"daily_input": daily_input([stop], travel_date=FRIDAY), "opening_hours": {}}, runtime,
    )

    # 출발지와 도착지가 같은 호텔이라 기준 장소는 2곳
    assert set(result["restaurant_candidates"]) == {"pid-hotel", "pid-stop"}
    assert [c.restaurant_id for c in result["restaurant_candidates"]["pid-stop"]] == ["1", "2", "3"]
    assert result["restaurant_details"]["1"].opening_intervals == [(660, 1320)]
    # 자동 배정이 넓혀 찾는 가장 큰 반경(3,000m)으로 식사 후보를 조회한다
    assert [query[2:] for query in services.restaurants.radius_queries] == [(3000, "meal"), (3000, "meal")]
    # 여행 날짜와 전날의 영업 구간을 함께 조회
    assert services.restaurants.hour_queries[-1][1] == [4, 5]


def test_day_without_stops_and_meals_skips_planning(runtime, services):
    # 19:30 시작이라 식사가 없고 관광지도 없는 날
    result = run_daily_plan({"daily_input": daily_input([], start_at=time(19, 30)), "opening_hours": {}}, runtime, {})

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
        "opening_hours": {},
    }
    state.update(collect_restaurant_candidates_node(state, runtime))
    return state


def test_restaurant_context_counts_by_radius_and_start_time(runtime):
    stop = route_stop("pid-a")

    text = build_restaurant_context(optimize_state(runtime, [stop]), {1: stop}, 90, ["lunch"])

    assert "[반경 500m] 음식점 2곳 (영업시간 확인 2곳, 미확인 0곳)" in text
    assert "[반경 1,000m] 음식점 3곳 (영업시간 확인 3곳, 미확인 0곳)" in text
    # 11:00~22:00 영업이므로 점심 시작 시각마다 반경 안의 모든 음식점에서 식사 가능
    assert "점심 시작 시각별 식사 가능: 11:00 2곳 | 11:30 2곳 | 12:00 2곳 | 12:30 2곳 | 13:00 2곳" in text


def test_optimize_daily_route_converts_numbers_to_place_ids(runtime, services):
    stops = [route_stop("pid-a"), route_stop("pid-b", requested=True)]

    result = optimize_daily_route_node(optimize_state(runtime, stops), runtime)["optimized_route"]

    assert result.ordered_place_ids == ["pid-a", "pid-b"]
    assert [
        (meal.meal_type, meal.anchor_place_id, meal.estimated_start_time, meal.duration_minutes)
        for meal in result.meal_plans
    ] == [
        ("lunch", "pid-a", time(12, 0), 90),
        ("dinner", "pid-b", time(18, 0), 90),
    ]
    prompt = services.llm.prompts["route_optimization"][0]
    # 직접 넣었거나 요청한 곳만 사용자 요청 장소로 알린다
    assert "관광지명: pid-a\n사용자 요청 장소: 아니오" in prompt
    assert "관광지 번호: 2\n관광지명: pid-b\n사용자 요청 장소: 예" in prompt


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
        optimize_daily_route_node(optimize_state(runtime, [route_stop("pid-a"), route_stop("pid-b")]), runtime)


def test_optimize_daily_route_rejects_meal_outside_window_after_retries():
    def response(prompt):
        data = route_optimization_response(prompt)
        # 점심 시작 허용 시간은 11:00~13:00
        data["meal_plans"][0]["estimated_start_time"] = "13:30"
        return data

    runtime = optimize_with(response)
    with pytest.raises(LlmValidationError, match=r"점심: 식사 시작 시각\(13:30\)이 시작 허용 시간대\(11:00~13:00\)를 벗어났습니다"):
        optimize_daily_route_node(optimize_state(runtime, [route_stop("pid-a")]), runtime)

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
        optimize_daily_route_node(optimize_state(runtime, [route_stop("pid-a"), route_stop("pid-b")]), runtime)


def test_optimize_daily_route_accepts_anchor_right_after_meal():
    # 첫 관광지 전 점심은 첫 관광지, 마지막 관광지 뒤 저녁은 도착 장소(호텔) 근처에서 식당을 찾을 수 있다
    def response(prompt):
        data = route_optimization_response(prompt)
        data["meal_plans"][0].update(after_visit_count=0, anchor_place_number=1)
        data["meal_plans"][1].update(after_visit_count=2, anchor_place_number=3)
        return data

    runtime = optimize_with(response)
    state = optimize_state(runtime, [route_stop("pid-a"), route_stop("pid-b")])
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
    result = optimize_daily_route_node(optimize_state(runtime, [route_stop("pid-a")]), runtime)["optimized_route"]

    assert [meal.estimated_start_time for meal in result.meal_plans] == [time(12, 0), time(18, 0)]
    prompts = runtime.context.services.llm.prompts["route_optimization"]
    assert len(prompts) == 2
    assert "- 저녁: 식사 시작 시각(19:30)이 시작 허용 시간대(17:00~19:00)를 벗어났습니다." in prompts[1]


def anchor_info(model, place_id: str):
    return model(place_name=place_id, place_id=place_id, latitude=BASE_LAT, longitude=BASE_LNG, address="주소")


def test_daily_inputs_follow_itinerary():
    settings = TripSettings(
        entry_date=FRIDAY, departure_date=date(2027, 1, 17), entry_time=time(10, 0), departure_time=time(20, 0),
        daily_start_time=time(9, 0), daily_end_time=time(21, 0), pace="널널",
    )
    itinerary = Itinerary(
        days=[
            itinerary_day(
                1,
                visit_stop("pid-ai", added_by="ai", city="나라시", minutes=80, source="ai"),
                meal_stop("lunch", "1", chosen=False),
                visit_stop("pid-request", added_by="ai", request_id="R1"),
                visit_stop("pid-cafe", "cafe", restaurant_id="2", category="카페"),
                meal_stop("dinner", None, "pid-map", minutes=120, source="user"),
                excluded=[ExcludedStop(place=visit_stop("pid-out", added_by="ai", city="교토시"), reason="시간이 부족해요")],
            ),
            itinerary_day(2, visit_stop("pid-bar", "bar", minutes=40, source="user")),
            itinerary_day(3),
        ],
        hotel=anchor_info(HotelInfo, "pid-hotel"),
        arrival_airport=anchor_info(ArrivalAirportInfo, "pid-kix"),
        departure_airport=anchor_info(DepartureAirportInfo, "pid-itm"),
    )

    inputs = build_daily_route_inputs_node({
        "itinerary": itinerary, "trip_days": settings.trip_days(), "pace": "널널", "days": [1, 3],
    })["daily_route_inputs"]

    # 지정한 날만 계획하고, 첫날은 입국 공항에서, 마지막 날은 출국 공항으로 간다. 20:00 출국이라 3일차 저녁은 없다
    assert [(item.day, item.start.place_id, item.end.place_id, item.end_time_is_strict, item.meals) for item in inputs] == [
        (1, "pid-kix", "pid-hotel", False, ["lunch", "dinner"]),
        (3, "pid-hotel", "pid-itm", True, ["lunch"]),
    ]
    first = inputs[0]
    # 들를 곳은 관광지·카페·바와 전에 AI가 뺀 곳이다. 요청했거나 직접 넣은 곳은 요청 장소로 다루고,
    # 이미 정한 머무는 시간은 넘겨 다시 조사하지 않는다. 카페의 활동은 정해져 있다
    assert [(stop.place_id, stop.requested, stop.stay_minutes, stop.planned_activity) for stop in first.stops] == [
        ("pid-ai", False, 80, None),
        ("pid-request", True, None, None),
        ("pid-cafe", True, None, "카페·디저트"),
        ("pid-out", False, None, None),
    ]
    assert first.stops[2].restaurant_id == "2"
    # 권장 도시 방문 순서는 그날 들를 곳들의 도시를 모은 것이다(도시가 없는 곳은 건너뛴다)
    assert first.city_order == ["나라시", "교토시"]
    # 고른 식당만 고른 끼니의 고정 식사로 넘긴다. AI가 배정한 점심은 다시 고른다. 직접 고친 식사 시간은 함께 넘긴다
    assert [(meal.meal_type, meal.place.place_id, meal.restaurant_id, meal.minutes) for meal in first.fixed_meals] == [
        ("dinner", "pid-map", None, 120),
    ]


def fixed_meal(
    meal_type: str,
    place_id: str,
    restaurant_id: str | None = None,
    dlat: float = 0.0,
    minutes: int | None = None,
) -> FixedMeal:
    # 기준점에서 북쪽으로 dlat도 떨어진, 사용자가 고른 식당
    return FixedMeal(
        meal_type=meal_type,
        place=route_place(place_id, "restaurant", place_name=f"고른 {place_id}", latitude=BASE_LAT + dlat),
        restaurant_id=restaurant_id, category=None, minutes=minutes,
    )


def fixed_state(runtime, *fixed_meals: FixedMeal, opening_hours: dict | None = None) -> dict:
    # 관광지 둘(기준점의 pid-a, 북쪽으로 약 1.1km 떨어진 pid-b)과 고른 식당이 있는 하루
    stops = [route_stop("pid-a"), route_stop("pid-b", latitude=BASE_LAT + 0.01)]
    plan_input = daily_input(stops, travel_date=FRIDAY).model_copy(update={"fixed_meals": list(fixed_meals)})
    state = {
        "daily_input": plan_input,
        "place_details": {stop.place_id: PlaceVisitDetails(stay_minutes=60, stay_reason="이유") for stop in stops},
        "opening_hours": opening_hours or {},
    }
    state.update(collect_restaurant_candidates_node(state, runtime))
    return state


def test_optimize_daily_route_places_fixed_meal(runtime, services):
    # pid-b 바로 옆 식당. 가짜 응답은 점심을 pid-a 뒤, pid-b 앞에 두고 기준 장소를 pid-a로 적는다
    state = fixed_state(runtime, fixed_meal("lunch", "g-1", "1", dlat=0.01))
    result = optimize_daily_route_node(state, runtime)["optimized_route"]

    # 고른 식당은 앞뒤 장소 중 식당에서 더 가까운 pid-b를 기준 장소로 두고, 나머지 식사는 빈 끼니다
    assert [(meal.meal_type, meal.anchor_place_id, meal.fixed_place_id) for meal in result.meal_plans] == [
        ("lunch", "pid-b", "g-1"), ("dinner", "pid-b", None),
    ]
    # 지시문에는 고른 끼니와 식당 좌표, 그날 영업시간을 준다. 직접 고친 식사 시간이 없으면 소요 시간을 따로 적지 않는다
    prompt = services.llm.prompts["route_optimization"][0]
    assert (
        f"고정 식사 번호: 1\n끼니: 점심\n식당명: 고른 g-1\n좌표: {BASE_LAT + 0.01}, {BASE_LNG}\n그날 영업시간: 11:00~22:00\n" in prompt
    )
    assert "이 식사의 소요 시간" not in prompt and "소요 시간이 따로 적힌 고정 식사" not in prompt


def test_optimize_daily_route_uses_edited_meal_minutes(runtime, services):
    # 저녁 식당의 식사 시간만 120분으로 직접 고쳤다. 점심은 페이스대로 90분이다
    state = fixed_state(runtime, fixed_meal("dinner", "g-1", "1", minutes=120))

    result = optimize_daily_route_node(state, runtime)["optimized_route"]

    assert [(meal.meal_type, meal.duration_minutes) for meal in result.meal_plans] == [("lunch", 90), ("dinner", 120)]
    prompt = services.llm.prompts["route_optimization"][0]
    assert "그날 영업시간: 11:00~22:00\n이 식사의 소요 시간: 120분" in prompt
    assert "- 소요 시간이 따로 적힌 고정 식사는 식사 한 번의 소요 시간 대신 그 시간을 쓴다." in prompt


def test_optimize_daily_route_without_fixed_meals_has_no_fixed_section(runtime, services):
    optimize_daily_route_node(optimize_state(runtime, [route_stop("pid-a")]), runtime)

    assert "[고정 식사]" not in services.llm.prompts["route_optimization"][0]


def test_optimize_daily_route_rejects_unused_fixed_meal():
    # 고른 식당을 어느 식사에도 쓰지 않았다
    def response(prompt):
        data = route_optimization_response(prompt)
        data["meal_plans"][0]["fixed_meal_number"] = None
        return data

    runtime = optimize_with(response)
    error = "고정 식사 1(고른 g-1)는 점심에 정확히 한 번 넣어야 합니다(지금 0번)."
    with pytest.raises(LlmValidationError, match=re.escape(error)):
        optimize_daily_route_node(fixed_state(runtime, fixed_meal("lunch", "g-1", "1")), runtime)


def test_optimize_daily_route_rejects_fixed_meal_moved_to_other_meal():
    # 점심으로 고른 식당을 저녁에 넣고, 없는 번호를 점심에 적었다
    def response(prompt):
        data = route_optimization_response(prompt)
        data["meal_plans"][0]["fixed_meal_number"] = 2
        data["meal_plans"][1]["fixed_meal_number"] = 1
        return data

    runtime = optimize_with(response)
    with pytest.raises(LlmValidationError) as error:
        optimize_daily_route_node(fixed_state(runtime, fixed_meal("lunch", "g-1", "1")), runtime)

    for expected in (
        "고정 식사 1(고른 g-1)는 점심에 정확히 한 번 넣어야 합니다(지금 0번).",
        "고정 식사 1(고른 g-1)는 점심 식당이라 저녁에 넣을 수 없습니다.",
        "없는 고정 식사 번호를 썼습니다(2). 고정 식사 번호는 1~1입니다.",
    ):
        assert expected in str(error.value)


def test_optimize_daily_route_rejects_fixed_meal_when_closed():
    # 고른 식당이 17:00에 열어 12:00부터 90분 점심에는 영업하지 않는다
    runtime = SimpleNamespace(context=GraphContext(
        services=build_fake_services(restaurants=FakeRestaurants(open_time="17:00:00")),
    ))
    error = "점심: 고정 식사 1(고른 g-1)는 12:00부터 90분 동안 영업하지 않습니다(그날 영업시간: 17:00~22:00)."

    with pytest.raises(LlmValidationError, match=re.escape(error)):
        optimize_daily_route_node(fixed_state(runtime, fixed_meal("lunch", "g-1", "1")), runtime)


def test_fixed_meal_without_db_restaurant_has_unknown_hours(runtime, services):
    # 지도·검색으로 고른 식당은 DB에 없어 영업시간을 모른다(영업 여부로 막지 않는다)
    state = fixed_state(runtime, fixed_meal("lunch", "pid-map"))

    assert state["fixed_restaurants"]["pid-map"].opening_intervals is None
    optimize_daily_route_node(state, runtime)
    assert "그날 영업시간: 미확인" in services.llm.prompts["route_optimization"][0]


def test_fixed_meal_without_db_restaurant_uses_hours_looked_up_before(runtime, services):
    # 전에 시간표를 만들며 조회해 둔 영업시간(금요일 11:30~14:00)이 있으면 그 시간을 알려 준다. 새로 조회하지는 않는다
    friday = {"open": {"day": 5, "hour": 11, "minute": 30}, "close": {"day": 5, "hour": 14, "minute": 0}}
    state = fixed_state(runtime, fixed_meal("lunch", "pid-map"), opening_hours={"pid-map": {"periods": [friday]}})

    optimize_daily_route_node(state, runtime)
    assert "그날 영업시간: 11:30~14:00" in services.llm.prompts["route_optimization"][0]
    assert services.places.hour_lookups == []
