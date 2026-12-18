"""A(장소 계획) 단계의 응답 검증과 노드."""

from datetime import date, time
from types import SimpleNamespace

import pytest

from backend.graphs.context import GraphContext
from backend.graphs.nodes.place_planning import (
    airport_planning_node,
    draft_planning_node,
    find_google_place_id_node,
    find_request_id_errors,
    hotel_planning_node,
    initialize_state,
    validate_city_plan,
    validate_place_plan,
)
from backend.models.llm_outputs import CityPlanningResult, PlacePlanningResult
from backend.models.places import (
    DayCityPlan,
    DayPlace,
    DayPlacePlan,
    RequestedPlace,
    RequestedPlaceCity,
    RequestedPlaceVisit,
)
from backend.models.trip_days import TripDay, build_trip_days
from backend.models.trip_input import SelectedPlace
from backend.prompts.city_planning import build_trip_days_text
from backend.services.llm import LlmValidationError
from tests.fakes import PLACES, FakeLlm, build_fake_services, city_planning_response, place_data


def requested_place(request_id: str, name: str) -> RequestedPlace:
    return RequestedPlace(request_id=request_id, **place_data(f"pid-{request_id}", name))


def two_day_trip(entry_time: time = time(10, 0)) -> list[TripDay]:
    # 1박 2일(1월 15일 입국, 16일 22:00 출국), 하루 활동 시간은 기본값
    return build_trip_days(
        date(2027, 1, 15), entry_time, date(2027, 1, 16), time(22, 0), time(9, 0), time(21, 0), 90,
    )


def day_place(name: str, search_name: str, city: str = "오사카시") -> DayPlace:
    return DayPlace(
        city=city, place_name=name, search_name=search_name,
        reason="선정 이유", planned_activity=f"{name} 관람",
    )


def test_find_request_id_errors_reports_duplicates_missing_and_unknown():
    errors = find_request_id_errors(["R1", "R1"], ["R3"], ["R1", "R2"])

    assert errors == [
        "요청 장소가 중복된 항목: ['R1']",
        "요청 장소 처리가 누락된 항목: ['R2']",
        "처리 대상이 아닌 요청 장소: ['R3']",
    ]


def city_result(**fields) -> CityPlanningResult:
    values = {
        "day_city_plans": [
            DayCityPlan(day=1, cities=["오사카시"], reason="이유"),
            DayCityPlan(day=2, cities=["교토시"], reason="이유"),
        ],
        "hotel_area": "난바역 주변",
        "hotel_reason": "이유",
        "requested_place_cities": [RequestedPlaceCity(request_id="R1", city="교토시", reason="주소")],
        "excluded_requested_places": [],
    }
    values.update(fields)
    return CityPlanningResult(**values)


def test_validate_city_plan_accepts_valid_plan():
    assert validate_city_plan(city_result(), two_day_trip(), [requested_place("R1", "기요미즈데라")]) == []


def test_validate_city_plan_rejects_move_only_day():
    # 21:00 입국이라 1일차는 이동만 하는 날
    trip_days = two_day_trip(entry_time=time(21, 0))

    assert validate_city_plan(city_result(), trip_days, [requested_place("R1", "기요미즈데라")]) == [
        "이동만 하는 날에 도시를 배정한 일차: [1]",
    ]
    assert validate_city_plan(
        city_result(day_city_plans=[DayCityPlan(day=2, cities=["교토시"], reason="이유")]),
        trip_days,
        [requested_place("R1", "기요미즈데라")],
    ) == []


def test_validate_city_plan_collects_all_errors():
    result = city_result(
        day_city_plans=[
            DayCityPlan(day=1, cities=["오사카시"], reason="이유"),
            DayCityPlan(day=1, cities=[" "], reason="이유"),
            DayCityPlan(day=4, cities=["나라시"], reason="이유"),
        ],
        hotel_area=" ",
        requested_place_cities=[RequestedPlaceCity(request_id="R1", city="고베시", reason="주소")],
    )

    assert validate_city_plan(result, two_day_trip(), [requested_place("R1", "기타노")]) == [
        "중복된 일차: [1]",
        "누락된 일차: [2]",
        "여행 기간(2일) 밖의 일차: [4]",
        "1일차에 빈 도시명이 있습니다.",
        "숙박 권역이 비어 있습니다.",
        "요청 장소 R1의 도시 '고베시'가 일차별 도시 목록에 없습니다.",
    ]


def test_validate_place_plan_requires_exact_city_name():
    result = PlacePlanningResult(
        day_place_plans=[DayPlacePlan(day=1, places=[day_place("기요미즈데라", "Kiyomizu-dera, Kyoto", city="교토")])],
        requested_place_visits=[],
        excluded_requested_places=[],
    )

    assert validate_place_plan(result, [DayCityPlan(day=1, cities=["교토시"], reason="이유")], []) == [
        "1일차 '기요미즈데라'의 city '교토'가 방문 도시 ['교토시']에 없습니다.",
    ]


def test_validate_place_plan_detects_missing_day_and_requested_place_on_wrong_day():
    result = PlacePlanningResult(
        day_place_plans=[DayPlacePlan(day=1, places=[])],
        requested_place_visits=[
            RequestedPlaceVisit(request_id="R1", day=1, planned_activity="관람", reason="이유"),
        ],
        excluded_requested_places=[],
    )
    day_city_plans = [
        DayCityPlan(day=1, cities=["오사카시"], reason="이유"),
        DayCityPlan(day=2, cities=["교토시"], reason="이유"),
    ]

    assert validate_place_plan(
        result, day_city_plans, [RequestedPlaceCity(request_id="R1", city="교토시", reason="주소")],
    ) == [
        "관광지 계획이 누락된 일차: [2]",
        "요청 장소 R1의 도시 '교토시'가 1일차 방문 도시 ['오사카시']에 없습니다.",
    ]


def test_validate_place_plan_allows_day_without_places():
    assert validate_place_plan(
        PlacePlanningResult(
            day_place_plans=[DayPlacePlan(day=1, places=[])],
            requested_place_visits=[],
            excluded_requested_places=[],
        ),
        [DayCityPlan(day=1, cities=["오사카시"], reason="이유")],
        [],
    ) == []


def test_initialize_state_numbers_requested_places_and_builds_trip_days(trip_input):
    trip = trip_input.model_copy(
        update={"visit_places": [*trip_input.visit_places, SelectedPlace(**PLACES["Shinsaibashi, Osaka"])]}
    )

    state = initialize_state(trip)

    # 고른 장소를 검색하지 않고 입력 순서대로 번호만 붙인다
    assert [(place.request_id, place.place_id) for place in state["requested_places"]] == [
        ("R1", "pid-castle"),
        ("R2", "pid-shinsaibashi"),
    ]
    assert [day.day for day in state["trip_days"]] == [1, 2, 3]
    # 요청 장소는 dict로 바뀌지 않고 모델 그대로 상태에 들어간다
    assert all(isinstance(place, SelectedPlace) for place in state["visit_places"])


def test_draft_planning_tells_move_only_days(trip_input, runtime, services):
    # 21:00 입국이라 1일차는 공항→숙소 이동만 하는 날
    state = initialize_state(trip_input.model_copy(update={"entry_time": time(21, 0)}))
    # 그래프처럼 공항 선정이 도시 계획보다 먼저 실행된다
    state.update(airport_planning_node(state, runtime))

    result = draft_planning_node(state, runtime)

    prompt = services.llm.prompts["city_planning"][0]
    assert (
        "- 1일차(2027-01-15, 금): 이동만 하는 날(21:00 입국, 입국 공항→숙소). 도시를 배정하지 않는다."
        in prompt
    )
    assert [plan.day for plan in result["day_city_plans"]] == [2, 3]


def test_draft_planning_passes_airports_hotel_and_trip_days(trip_input, runtime, services):
    state = initialize_state(trip_input.model_copy(update={
        "reserved_hotel": SelectedPlace(**PLACES["난바역 주변 호텔"]),
        "entry_airport_code": "KIX",
        "departure_airport_code": "ITM",
    }))
    state.update(airport_planning_node(state, runtime))

    draft_planning_node(state, runtime)

    prompt = services.llm.prompts["city_planning"][0]
    for expected in (
        "입국 공항:\n간사이 국제공항 (일본 오사카부 이즈미사노시)",
        "출국 공항:\n오사카 국제공항 (일본 오사카부 도요나카시)",
        "- 1일차(2027-01-15, 금): 11:00~21:00, 입국 공항에서 출발(10:00 입국)",
        "- 2일차(2027-01-16, 토): 09:00~21:00",
        "- 3일차(2027-01-17, 일): 09:00~20:00, 출국 공항 도착 마감(22:00 출국)",
        "R1: 오사카성\n- 주소: 일본 오사카부 오사카시 오사카성",
        "예약한 호텔:\n난바 호텔\n- 주소: 일본 오사카부 오사카시 난바 호텔",
    ):
        assert expected in prompt


def test_trip_days_text_for_departure_move_only_day_and_day_trip():
    # 10:00 출국은 08:00 공항 도착 마감이라 마지막 날은 숙소→공항 이동만 한다
    trip_days = build_trip_days(
        date(2027, 1, 15), time(10, 0), date(2027, 1, 16), time(10, 0), time(9, 0), time(21, 0), 90,
    )
    assert build_trip_days_text(trip_days, time(10, 0), time(10, 0)).splitlines()[-1] == (
        "- 2일차(2027-01-16, 토): 이동만 하는 날(10:00 출국, 숙소→출국 공항). 도시를 배정하지 않는다."
    )

    # 당일치기는 입국 공항 출발과 출국 공항 도착 마감을 함께 적는다
    day_trip = build_trip_days(
        date(2027, 1, 15), time(8, 0), date(2027, 1, 15), time(22, 0), time(9, 0), time(21, 0), 90,
    )
    assert build_trip_days_text(day_trip, time(8, 0), time(22, 0)) == (
        "- 1일차(2027-01-15, 금): 09:00~20:00, 입국 공항에서 출발(08:00 입국), 출국 공항 도착 마감(22:00 출국)"
    )


def test_find_google_place_id_prefers_requested_place_and_searches_once(runtime, services):
    # 요청 장소와 같은 Place ID로 검색되는 추가 관광지
    services.places.places["Osaka Castle Park, Osaka"] = PLACES["오사카성"]
    state = {
        "day_place_plans": [
            DayPlacePlan(day=1, places=[
                day_place("도톤보리", "Dotonbori, Osaka"),
                day_place("오사카성 공원", "Osaka Castle Park, Osaka"),
            ]),
            DayPlacePlan(day=2, places=[day_place("도톤보리 야경", "Dotonbori, Osaka")]),
        ],
        "requested_places": [
            RequestedPlace(request_id="R1", **PLACES["오사카성"]),
        ],
        "requested_place_cities": [RequestedPlaceCity(request_id="R1", city="오사카시", reason="주소")],
        "requested_place_visits": [
            RequestedPlaceVisit(request_id="R1", day=2, planned_activity="성 관람", reason="이유"),
        ],
    }

    result = find_google_place_id_node(state, runtime)

    # 요청 장소가 같은 장소의 1일차 관광지보다 우선하고, 도톤보리는 먼저 나온 1일차만 남는다
    assert [
        (place.day, place.place_id, place.request_id, place.search_name)
        for place in result["google_maps_places"]
    ] == [
        (1, "pid-dotonbori", None, "Dotonbori, Osaka"),
        (2, "pid-castle", "R1", None),
    ]
    assert services.places.searches.count("Dotonbori, Osaka") == 1


def test_find_google_place_id_skips_place_without_search_result(runtime, services):
    state = {
        "day_place_plans": [
            DayPlacePlan(day=1, places=[
                day_place("도톤보리", "Dotonbori, Osaka"),
                day_place("없는 관광지", "Unknown Place, Osaka"),
            ]),
        ],
        "requested_places": [],
        "requested_place_cities": [],
        "requested_place_visits": [],
    }

    result = find_google_place_id_node(state, runtime)

    assert [place.place_id for place in result["google_maps_places"]] == ["pid-dotonbori"]


def test_draft_planning_retries_when_day_is_missing(trip_input, runtime, services):
    # 첫 응답은 3일차를 빠뜨리고, 재질문 뒤에는 모든 날을 채운다
    responses = []

    def respond(prompt: str) -> dict:
        response = city_planning_response(prompt)
        if not responses:
            response["day_city_plans"] = response["day_city_plans"][:2]
        responses.append(response)
        return response

    services.llm.responses["city_planning"] = respond
    state = initialize_state(trip_input)
    state.update(airport_planning_node(state, runtime))

    result = draft_planning_node(state, runtime)

    assert [plan.day for plan in result["day_city_plans"]] == [1, 2, 3]
    prompts = services.llm.prompts["city_planning"]
    assert len(prompts) == 2
    assert prompts[1].startswith(prompts[0])
    assert prompts[1].endswith(
        "[이전 응답의 오류]\n"
        "이전 응답이 아래 규칙을 지키지 않았다. 오류를 모두 고쳐 응답 전체를 다시 작성한다.\n"
        "- 누락된 일차: [3]\n"
    )


def test_hotel_planning_uses_reserved_hotel_without_search(runtime, services):
    result = hotel_planning_node({"reserved_hotel": SelectedPlace(**PLACES["난바역 주변 호텔"])}, runtime)

    assert result["hotel_info"].place_id == "pid-hotel"
    assert services.places.searches == []


def test_hotel_planning_searches_hotel_area(runtime, services):
    result = hotel_planning_node({"reserved_hotel": None, "hotel_area": "난바역 주변"}, runtime)

    assert result["hotel_info"].place_id == "pid-hotel"
    assert services.places.searches == ["난바역 주변 호텔"]


def test_airport_planning_uses_selected_airports_without_llm(runtime, services):
    # 사용자가 고른 공항은 입국·출국이 달라도 된다
    result = airport_planning_node(
        {"prefecture": "오사카", "entry_airport_code": "KIX", "departure_airport_code": "ITM"}, runtime,
    )

    assert result["arrival_airport_info"].place_id == "pid-kix"
    assert result["departure_airport_info"].place_id == "pid-itm"
    assert services.llm.prompts["airport_selection"] == []


def airport_runtime(*responses: dict) -> tuple[SimpleNamespace, FakeLlm]:
    # 공항 선정 응답을 차례대로 돌려주는 가짜 LLM
    queue = list(responses)
    llm = FakeLlm({"airport_selection": lambda prompt: queue.pop(0)})
    return SimpleNamespace(context=GraphContext(services=build_fake_services(llm=llm))), llm


LLM_AIRPORT_STATE = {"prefecture": "오사카", "entry_airport_code": None, "departure_airport_code": None}


def test_airport_planning_requires_same_airport_from_llm():
    different = {"arrival_airport_code": "KIX", "departure_airport_code": "ITM"}
    runtime, llm = airport_runtime(different, different, different)

    # 처음 질문과 재질문 2번이 모두 틀리면 실패한다
    with pytest.raises(LlmValidationError, match="공항 선정 응답 검증 실패: 현재는 입국·출국 공항을 동일하게 선정해야 합니다"):
        airport_planning_node(LLM_AIRPORT_STATE, runtime)

    assert len(llm.prompts["airport_selection"]) == 3
    assert "오사카" in llm.prompts["airport_selection"][0]


def test_airport_planning_retries_with_errors_until_valid():
    runtime, llm = airport_runtime(
        {"arrival_airport_code": "HND", "departure_airport_code": "KIX"},
        {"arrival_airport_code": "kix", "departure_airport_code": "KIX"},
    )

    result = airport_planning_node(LLM_AIRPORT_STATE, runtime)

    assert result["arrival_airport_info"].place_id == "pid-kix"
    # 재질문에는 이전 응답이 어긴 규칙을 붙인다
    retry_prompt = llm.prompts["airport_selection"][1]
    assert "[이전 응답의 오류]" in retry_prompt
    assert "- 공항 후보에 없는 코드가 선택되었습니다: HND" in retry_prompt
    assert "- 현재는 입국·출국 공항을 동일하게 선정해야 합니다." in retry_prompt
