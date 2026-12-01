"""가짜 서비스로 A(장소 계획) → B(동선 계획) → C(시간표) 그래프 실행."""

from datetime import time

from backend.graphs.context import GraphContext
from backend.graphs.pipeline import run_all_stages
from backend.graphs.place_stage import place_stage_graph


def test_all_stages_with_fake_services(trip_input, services):
    result = run_all_stages(trip_input, services)

    # A: 검색되지 않은 요청 장소는 조회 단계에서 제외되고 나머지는 2일차에 배정된다
    assert [(item.request_id, item.stage) for item in result["requested_place_exclusions"]] == [
        ("R2", "place_lookup"),
    ]
    assert [(place.day, place.request_id) for place in result["google_maps_places"] if place.request_id] == [
        (2, "R1"),
    ]
    assert result["hotel_info"].place_id == "pid-hotel"
    assert result["arrival_airport_info"].place_id == "pid-kix"

    # B: 입국 1시간 뒤 공항 출발, 출국 2시간 전 공항 도착 마감
    inputs = result["daily_route_inputs"]
    assert [item.day for item in inputs] == [1, 2, 3]
    assert inputs[0].start_at == time(11, 0)
    assert inputs[0].start.place_type == "airport"
    assert inputs[-1].end_by == time(20, 0)
    assert inputs[-1].end_time_is_strict
    assert [len(item.stops) for item in inputs] == [1, 3, 1]

    # C: 날짜마다 점심·저녁 식당이 배정되고 이동부터 시작하는 시간표가 만들어진다
    routes = result["daily_routes"]
    assert [route.day for route in routes] == [1, 2, 3]
    for route in routes:
        assert [item.meal_type for item in route.selected_meals] == ["lunch", "dinner"]
        assert route.daily_schedule[0].type == "move"


def test_place_stage_returns_only_place_results(trip_input, services):
    output = place_stage_graph.invoke(trip_input.model_dump(), context=GraphContext(services=services))

    assert "entry_date" not in output
    assert {"day_city_plans", "google_maps_places", "hotel_info", "arrival_airport_info"} <= set(output)
