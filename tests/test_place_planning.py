"""A(장소 계획) 단계의 응답 검증과 노드."""

from datetime import date
from types import SimpleNamespace

import pytest

from backend.graphs.context import GraphContext
from backend.graphs.nodes.place_planning import (
    airport_planning_node,
    fetch_requested_places_node,
    find_google_place_id_node,
    find_request_id_errors,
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
from tests.fakes import PLACES, FakeLlm, build_fake_services, place_data


def requested_place(request_id: str, name: str) -> RequestedPlace:
    return RequestedPlace(request_id=request_id, input_name=name, **place_data(f"pid-{request_id}", name))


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
    validate_city_plan(
        city_result(), date(2027, 1, 15), date(2027, 1, 16), [requested_place("R1", "기요미즈데라")],
    )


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

    with pytest.raises(ValueError) as error:
        validate_city_plan(result, date(2027, 1, 15), date(2027, 1, 16), [requested_place("R1", "기타노")])

    message = str(error.value)
    for expected in (
        "중복된 일차: [1]",
        "누락된 일차: [2]",
        "여행 기간(2일) 밖의 일차: [4]",
        "1일차에 빈 도시명이 있습니다.",
        "숙박 권역이 비어 있습니다.",
        "요청 장소 R1의 도시 '고베시'가 일차별 도시 목록에 없습니다.",
    ):
        assert expected in message


def test_validate_place_plan_requires_exact_city_name():
    result = PlacePlanningResult(
        day_place_plans=[DayPlacePlan(day=1, places=[day_place("기요미즈데라", "Kiyomizu-dera, Kyoto", city="교토")])],
        requested_place_visits=[],
        excluded_requested_places=[],
    )

    with pytest.raises(ValueError) as error:
        validate_place_plan(result, [DayCityPlan(day=1, cities=["교토시"], reason="이유")], [])

    assert "1일차 '기요미즈데라'의 city '교토'가 방문 도시 ['교토시']에 없습니다." in str(error.value)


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

    with pytest.raises(ValueError) as error:
        validate_place_plan(
            result, day_city_plans, [RequestedPlaceCity(request_id="R1", city="교토시", reason="주소")],
        )

    message = str(error.value)
    assert "관광지 계획이 누락된 일차: [2]" in message
    assert "요청 장소 R1의 도시 '교토시'가 1일차 방문 도시 ['오사카시']에 없습니다." in message


def test_validate_place_plan_allows_day_without_places():
    validate_place_plan(
        PlacePlanningResult(
            day_place_plans=[DayPlacePlan(day=1, places=[])],
            requested_place_visits=[],
            excluded_requested_places=[],
        ),
        [DayCityPlan(day=1, cities=["오사카시"], reason="이유")],
        [],
    )


def test_fetch_requested_places_numbers_requests_and_records_exclusions(runtime, services):
    # 다른 이름이지만 같은 장소로 검색되는 요청
    services.places.places["Osaka Castle"] = PLACES["오사카성"]

    result = fetch_requested_places_node(
        {"visit_place": [" 오사카성 ", "오사카성", "", "없는 장소", "Osaka Castle"]},
        runtime,
    )

    assert [place.request_id for place in result["requested_places"]] == ["R1"]
    assert [
        (item.request_id, item.input_name, item.stage, item.reason)
        for item in result["requested_place_exclusions"]
    ] == [
        ("R2", "없는 장소", "place_lookup", "검색 결과 없음"),
        ("R3", "Osaka Castle", "place_lookup", "중복 요청 (같은 장소: R1 '오사카성')"),
    ]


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
            RequestedPlace(request_id="R1", input_name="오사카성", **PLACES["오사카성"]),
        ],
        "requested_place_cities": [RequestedPlaceCity(request_id="R1", city="오사카시", reason="주소")],
        "requested_place_visits": [
            RequestedPlaceVisit(request_id="R1", day=2, planned_activity="성 관람", reason="이유"),
        ],
    }

    result = find_google_place_id_node(state, runtime)

    # 요청 장소가 같은 장소의 1일차 관광지보다 우선하고, 도톤보리는 먼저 나온 1일차만 남는다
    assert [(place.day, place.place_id, place.request_id) for place in result["google_maps_places"]] == [
        (1, "pid-dotonbori", None),
        (2, "pid-castle", "R1"),
    ]
    assert services.places.searches.count("Dotonbori, Osaka") == 1


def test_airport_planning_uses_reserved_airport_without_llm(runtime, services):
    result = airport_planning_node({"prefecture": "오사카", "reserved_flight": "kix"}, runtime)

    assert result["arrival_airport_info"].place_id == "pid-kix"
    assert result["departure_airport_info"].place_id == "pid-kix"
    assert services.llm.prompts["airport_selection"] == []


def test_airport_planning_rejects_unknown_reserved_airport(runtime):
    with pytest.raises(ValueError, match="예약 공항을 DB에서 하나로 매칭할 수 없습니다"):
        airport_planning_node({"prefecture": "오사카", "reserved_flight": "없는 공항"}, runtime)


def test_airport_planning_requires_same_airport_from_llm():
    llm = FakeLlm({
        "airport_selection": lambda prompt: {"arrival_airport_code": "KIX", "departure_airport_code": "ITM"},
    })
    runtime = SimpleNamespace(context=GraphContext(services=build_fake_services(llm=llm)))

    with pytest.raises(ValueError, match="현재는 입국·출국 공항을 동일하게 선정해야 합니다"):
        airport_planning_node({"prefecture": "오사카"}, runtime)

    assert "오사카" in llm.prompts["airport_selection"][0]
