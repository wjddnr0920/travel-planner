"""가짜 서비스로 A(장소 계획) → B(동선 계획) → C(시간표) 그래프 실행."""

from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from backend.graphs.context import GraphContext
from backend.graphs.pipeline import run_all_stages
from backend.graphs.place_stage import place_stage_graph
from backend.graphs.schedule_stage import schedule_stage_graph
from tests.fakes import RecordingReporter, place_planning_response, route_optimization_response


def test_all_stages_with_fake_services(trip_input, services):
    reporter = RecordingReporter()
    result = run_all_stages(trip_input, services, reporter)

    # 단계 시작 → 날짜별 작업 완료 → 단계 결과(JSON) 순서로 보고한다
    assert reporter.events == [
        ("started", "places", None),
        ("finished", "places", sorted([
            "requested_places", "requested_place_cities", "requested_place_visits", "requested_place_exclusions",
            "day_city_plans", "hotel_area", "hotel_reason", "day_place_plans", "google_maps_places",
            "hotel_info", "arrival_airport_info", "departure_airport_info",
        ])),
        ("started", "routes", 3),
        ("day", "routes", 1, 3),
        ("day", "routes", 2, 3),
        ("day", "routes", 3, 3),
        ("finished", "routes", ["assigned_daily_plans", "daily_route_inputs", "failed_route_days"]),
        ("started", "schedule", 3),
        ("day", "schedule", 1, 3),
        ("day", "schedule", 2, 3),
        ("day", "schedule", 3, 3),
        ("finished", "schedule", ["daily_routes", "failed_schedule_days"]),
    ]

    # A: 요청 장소는 2일차에 배정되고, 숙소·공항을 고르지 않아 숙박 권역 호텔과 LLM이 고른 공항을 쓴다
    assert result["requested_place_exclusions"] == []
    assert [(place.day, place.request_id) for place in result["google_maps_places"] if place.request_id] == [
        (2, "R1"),
    ]
    assert result["hotel_info"].place_id == "pid-hotel"
    assert result["arrival_airport_info"].place_id == "pid-kix"

    # B: 입국 1시간 뒤 공항 출발, 출국 2시간 전 공항 도착 마감
    inputs = result["daily_route_inputs"]
    assert [item.day for item in inputs] == [1, 2, 3]
    assert inputs[0].start_at == datetime(2027, 1, 15, 11, 0)
    assert inputs[0].start.place_type == "airport"
    assert inputs[-1].end_by == datetime(2027, 1, 17, 20, 0)
    assert inputs[-1].end_time_is_strict
    assert [len(item.stops) for item in inputs] == [1, 3, 1]

    # C: 날짜마다 점심·저녁 식당이 배정되고 이동부터 시작하는 시간표가 만들어진다
    assert result["failed_route_days"] == []
    assert result["failed_schedule_days"] == []
    routes = result["daily_routes"]
    assert [route.day for route in routes] == [1, 2, 3]
    for route in routes:
        assert [item.meal_type for item in route.selected_meals] == ["lunch", "dinner"]
        assert route.daily_schedule[0].type == "move"


def test_place_stage_returns_only_place_results(trip_input, services):
    output = place_stage_graph.invoke(trip_input.model_dump(), context=GraphContext(services=services))

    assert "entry_date" not in output
    assert {"day_city_plans", "google_maps_places", "hotel_info", "arrival_airport_info"} <= set(output)


def test_place_stage_skips_move_only_day(trip_input, services):
    # 21:00 입국이라 1일차는 이동만 하는 날. 관광지 계획은 2·3일차만 받아 그 날짜만 응답한다
    def respond(prompt: str) -> dict:
        response = place_planning_response(prompt)
        response["day_place_plans"] = [plan for plan in response["day_place_plans"] if plan["day"] != 1]
        return response

    services.llm.responses["place_planning"] = respond
    trip = trip_input.model_copy(update={"entry_time": time(21, 0)})

    output = place_stage_graph.invoke(trip.model_dump(), context=GraphContext(services=services))

    city_prompt = services.llm.prompts["city_planning"][0]
    assert "- 1일차(2027-01-15, 금): 이동만 하는 날" in city_prompt
    # 공항 선정이 먼저 실행되어 도시 계획이 LLM이 고른 공항을 안다
    assert "입국 공항:\n간사이 국제공항" in city_prompt
    assert [plan.day for plan in output["day_city_plans"]] == [2, 3]
    assert "Day 1" not in services.llm.prompts["place_planning"][0]
    assert {place.day for place in output["google_maps_places"]} == {2, 3}


def test_all_stages_with_move_only_first_and_last_days(trip_input, services):
    # 21:00 입국·10:30 출국이라 1일차와 3일차는 이동만 하는 날. 관광지 계획은 2일차만 받는다
    def respond(prompt: str) -> dict:
        response = place_planning_response(prompt)
        response["day_place_plans"] = [plan for plan in response["day_place_plans"] if plan["day"] == 2]
        return response

    services.llm.responses["place_planning"] = respond
    trip = trip_input.model_copy(update={"entry_time": time(21, 0), "departure_time": time(10, 30)})

    result = run_all_stages(trip, services, RecordingReporter())

    assert [item.move_only for item in result["daily_route_inputs"]] == [True, False, True]
    # 동선 최적화는 2일차만 실행한다
    assert len(services.llm.prompts["route_optimization"]) == 1

    tokyo = ZoneInfo("Asia/Tokyo")
    first, _, last = result["daily_routes"]
    # 1일차: 22:00에 공항을 출발해 숙소로 이동만 한다
    assert [block.type for block in first.daily_schedule] == ["move"]
    assert first.transit_legs[0].requested_departure_at == datetime(2027, 1, 15, 22, 0, tzinfo=tokyo)
    assert first.selected_meals == []
    # 3일차: 08:30 공항 도착 마감에서 추정 62분을 빼 07:20에 숙소를 출발한다
    assert [block.type for block in last.daily_schedule] == ["move"]
    assert last.transit_legs[0].requested_departure_at == datetime(2027, 1, 17, 7, 20, tzinfo=tokyo)
    assert (last.transit_legs[0].origin.place.place_type, last.transit_legs[0].destination.place.place_type) == (
        "hotel", "airport",
    )


def test_failed_route_day_does_not_stop_other_days(trip_input, services):
    # 2일차 동선 최적화 호출에서 외부 오류가 나면 그날만 실패한다
    def respond(prompt: str) -> dict:
        if "여행 날짜: 2027-01-16" in prompt:
            raise RuntimeError("LLM 호출 실패")
        return route_optimization_response(prompt)

    services.llm.responses["route_optimization"] = respond

    result = run_all_stages(trip_input, services, RecordingReporter())

    assert [(item.day, item.reason) for item in result["failed_route_days"]] == [(2, "LLM 호출 실패")]
    # 음식점 배정과 시간표는 성공한 날끼리만 한다
    assert [plan.daily_input.day for plan in result["assigned_daily_plans"]] == [1, 3]
    assert [route.day for route in result["daily_routes"]] == [1, 3]
    assert result["failed_schedule_days"] == []


def test_failed_schedule_day_does_not_stop_other_days(trip_input, services, monkeypatch):
    # 3일차 교통 조회에서 오류가 나면 그날 시간표만 실패한다
    lookup = services.transit.lookup

    def failing_lookup(origin, destination, departure_at):
        if departure_at.date() == date(2027, 1, 17):
            raise RuntimeError("교통 조회 오류")
        return lookup(origin, destination, departure_at)

    monkeypatch.setattr(services.transit, "lookup", failing_lookup)

    result = run_all_stages(trip_input, services, RecordingReporter())

    assert [(item.day, item.reason) for item in result["failed_schedule_days"]] == [(3, "교통 조회 오류")]
    assert [route.day for route in result["daily_routes"]] == [1, 2]
    assert result["failed_route_days"] == []


def test_schedule_stage_returns_empty_lists_without_plans(services):
    # B에서 모든 날이 실패해 시간표로 보낼 날이 없는 경우
    output = schedule_stage_graph.invoke({"assigned_daily_plans": []}, context=GraphContext(services=services))

    assert output == {"daily_routes": [], "failed_schedule_days": []}
