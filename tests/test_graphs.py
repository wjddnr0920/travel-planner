"""가짜 서비스로 여행 문서에서 A(장소 계획) → B(동선 계획) → C(시간표)를 한 단계씩 실행."""

from collections import Counter
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from langchain_core.callbacks import BaseCallbackHandler

from backend.graphs.context import GraphContext
from backend.graphs.pipeline import STAGE_OUTPUT_ADAPTERS, find_changed_days, run_stage
from backend.graphs.place_stage import place_stage_graph
from backend.graphs.route_stage import ROUTE_DAY_FAILURE_REASON
from backend.graphs.schedule_stage import SCHEDULE_DAY_FAILURE_REASON, schedule_stage_graph
from backend.models.places import ArrivalAirportInfo, DepartureAirportInfo
from backend.models.trip_document import TripDocument
from tests.fakes import (
    fail_second_day_route,
    new_trip_document,
    place_planning_response,
    route_optimization_response,
)


def run_stages(
    document: TripDocument,
    services,
    *stages: str,
    days: list[int] | None = None,
    progress: list | None = None,
    config: dict | None = None,
) -> TripDocument:
    """단계를 차례로 실행하고 결과(JSON)를 문서에 넣는다(동선 단계가 채운 장소 문서 포함). 저장소 없이 문서만 바꾼다."""
    progress = [] if progress is None else progress
    for stage in stages:
        outcome = run_stage(
            stage, document, days, services,
            lambda done_days, total_days: progress.append((stage, done_days, total_days)),
            config or {},
        )
        places = {} if outcome.places is None else {"places": outcome.places}
        document = document.model_copy(update={stage: outcome.result, "stage": stage, **places})
    return document


def load(document: TripDocument, stage: str) -> dict:
    # 문서에 저장된 단계 결과(JSON)를 단계 출력 모델로 다시 읽는다
    return STAGE_OUTPUT_ADAPTERS[stage].validate_python(getattr(document, stage))


class RootRunRecorder(BaseCallbackHandler):
    """그래프 실행마다 가장 바깥 실행(LangSmith trace의 최상위)의 이름과 메타데이터를 기록한다."""

    def __init__(self):
        self.roots: list[tuple] = []

    def on_chain_start(self, serialized, inputs, *, run_id, parent_run_id=None, metadata=None, **kwargs):
        if parent_run_id is None:
            self.roots.append((kwargs.get("name"), metadata))


def test_runs_each_stage_from_document(trip_input, services):
    progress = []
    document = run_stages(
        new_trip_document(trip_input.model_dump(mode="json")), services,
        "places", "routes", "schedule", progress=progress,
    )

    # A는 진행 일차가 없고, B·C는 시작할 때와 날짜별 작업이 끝날 때마다 알린다
    assert progress == [
        ("routes", 0, 3), ("routes", 1, 3), ("routes", 2, 3), ("routes", 3, 3),
        ("schedule", 0, 3), ("schedule", 1, 3), ("schedule", 2, 3), ("schedule", 3, 3),
    ]
    places, routes, schedule = (load(document, stage) for stage in ("places", "routes", "schedule"))

    # A: 장소 문서는 모든 일차를 담고, 요청 장소(R1)는 2일차 맨 앞에 온다. 숙소·공항을 고르지 않아
    # 숙박 권역 호텔과 LLM이 고른 공항을 쓰며, LLM 계획과 요청 장소 처리 기록은 A의 기록으로 남는다
    assert [[place.place_id for place in day.places] for day in places.days] == [
        ["pid-dotonbori"], ["pid-castle", "pid-kuromon", "pid-shinsaibashi"], ["pid-ebisubashi"],
    ]
    assert [(day.day, place.request_id) for day in places.days for place in day.places if place.request_id] == [
        (2, "R1"),
    ]
    assert places.hotel.place_id == "pid-hotel"
    assert places.arrival_airport.place_id == "pid-kix"
    assert places.ai_notes.requested_place_exclusions == []
    assert [plan.day for plan in places.ai_notes.day_city_plans] == [1, 2, 3]

    # B: 입국 1시간 뒤 공항 출발, 출국 2시간 전 공항 도착 마감
    inputs = routes["daily_route_inputs"]
    assert [item.day for item in inputs] == [1, 2, 3]
    assert inputs[0].start_at == datetime(2027, 1, 15, 11, 0)
    assert inputs[0].start.place_type == "airport"
    assert inputs[-1].end_by == datetime(2027, 1, 17, 20, 0)
    assert inputs[-1].end_time_is_strict
    assert [len(item.stops) for item in inputs] == [1, 3, 1]
    # 권장 도시 방문 순서는 그날 관광지들의 도시로 만든다
    assert [item.city_order for item in inputs] == [["오사카시"], ["오사카시"], ["오사카시"]]

    # C: 날짜마다 점심·저녁 식당이 배정되고 이동부터 시작하는 시간표가 만들어진다
    assert routes["failed_route_days"] == []
    assert schedule["failed_schedule_days"] == []
    assert [route.day for route in schedule["daily_routes"]] == [1, 2, 3]
    for route in schedule["daily_routes"]:
        assert [item.meal_type for item in route.selected_meals] == ["lunch", "dinner"]
        assert route.daily_schedule[0].type == "move"
    # 조회한 구간에는 고르지 않은 경로까지 모두 남는다. 이동을 생략한 구간은 조회하지 않아 없다
    legs = [leg for route in schedule["daily_routes"] for leg in route.transit_legs]
    assert {(leg.move_skipped, len(leg.transit.routes)) for leg in legs} == {(False, 2), (True, 0)}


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

    document = run_stages(new_trip_document(trip.model_dump(mode="json")), services, "places", "routes", "schedule")

    # 이동만 하는 날도 장소 문서에 빈 일차로 들어 있다
    assert [len(day.places) for day in load(document, "places").days] == [0, 3, 0]
    assert [item.move_only for item in load(document, "routes")["daily_route_inputs"]] == [True, False, True]
    # 동선 최적화는 2일차만 실행한다
    assert len(services.llm.prompts["route_optimization"]) == 1

    tokyo = ZoneInfo("Asia/Tokyo")
    first, _, last = load(document, "schedule")["daily_routes"]
    # 1일차: 22:00에 공항을 출발해 숙소로 이동만 한다
    assert [block.type for block in first.daily_schedule] == ["move"]
    assert first.transit_legs[0].requested_departure_at == datetime(2027, 1, 15, 22, 0, tzinfo=tokyo)
    assert first.selected_meals == []
    # 3일차: 08:30 공항 도착 마감에서 추정 62분과 여유 30분을 빼 06:50에 숙소를 출발한다
    assert [block.type for block in last.daily_schedule] == ["move"]
    assert last.transit_legs[0].requested_departure_at == datetime(2027, 1, 17, 6, 50, tzinfo=tokyo)
    assert (last.transit_legs[0].origin.place.place_type, last.transit_legs[0].destination.place.place_type) == (
        "hotel", "airport",
    )


def test_failed_route_day_does_not_stop_other_days(trip_input, services):
    services.llm.responses["route_optimization"] = fail_second_day_route

    document = run_stages(
        new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes", "schedule",
    )
    routes, schedule = load(document, "routes"), load(document, "schedule")

    assert [(item.day, item.reason) for item in routes["failed_route_days"]] == [(2, ROUTE_DAY_FAILURE_REASON)]
    # 음식점 배정과 시간표는 성공한 날끼리만 한다
    assert [plan.daily_input.day for plan in routes["assigned_daily_plans"]] == [1, 3]
    assert [route.day for route in schedule["daily_routes"]] == [1, 3]
    assert schedule["failed_schedule_days"] == []


def test_failed_schedule_day_does_not_stop_other_days(trip_input, services, monkeypatch):
    # 3일차 교통 조회에서 오류가 나면 그날 시간표만 실패한다
    lookup = services.transit.lookup

    def failing_lookup(origin, destination, departure_at):
        if departure_at.date() == date(2027, 1, 17):
            raise RuntimeError("교통 조회 오류")
        return lookup(origin, destination, departure_at)

    monkeypatch.setattr(services.transit, "lookup", failing_lookup)

    document = run_stages(
        new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes", "schedule",
    )
    schedule = load(document, "schedule")

    assert [(item.day, item.reason) for item in schedule["failed_schedule_days"]] == [(3, SCHEDULE_DAY_FAILURE_REASON)]
    assert [route.day for route in schedule["daily_routes"]] == [1, 2]
    assert load(document, "routes")["failed_route_days"] == []


def test_schedule_stage_returns_empty_lists_without_plans(services):
    # B에서 모든 날이 실패해 시간표로 보낼 날이 없는 경우
    output = schedule_stage_graph.invoke({"assigned_daily_plans": []}, context=GraphContext(services=services))

    assert output == {"daily_routes": [], "failed_schedule_days": []}


def test_route_stage_recalculates_only_selected_days(trip_input, services):
    document = run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes")
    before = load(document, "routes")

    # 다시 계산한 날을 알아볼 수 있게 동선 최적화 이유를 바꾼다
    def respond(prompt: str) -> dict:
        return {**route_optimization_response(prompt), "reason": "다시 계산한 동선"}

    services.llm.responses["route_optimization"] = respond
    services.llm.prompts["route_optimization"].clear()
    progress = []

    after = load(run_stages(document, services, "routes", days=[2], progress=progress), "routes")

    # 2일차만 동선을 다시 짜고, 1·3일차 결과는 그대로 둔다
    assert len(services.llm.prompts["route_optimization"]) == 1
    assert progress == [("routes", 0, 1), ("routes", 1, 1)]
    assert [plan.optimized_route.reason for plan in after["assigned_daily_plans"]] == [
        "테스트 동선", "다시 계산한 동선", "테스트 동선",
    ]
    assert [after["assigned_daily_plans"][index] for index in (0, 2)] == [
        before["assigned_daily_plans"][index] for index in (0, 2)
    ]
    assert [item.day for item in after["daily_route_inputs"]] == [1, 2, 3]

    # 그대로 둔 날의 식당을 세고 2일차를 배정하므로, 여행 전체에서 세 식당을 두 번씩 쓴다
    usage = Counter(
        meal.selected.restaurant.google_place_id
        for plan in after["assigned_daily_plans"]
        for meal in plan.selected_meals
    )
    assert usage == {"g-1": 2, "g-2": 2, "g-3": 2}


def test_route_stage_retry_replaces_failed_day(trip_input, services):
    services.llm.responses["route_optimization"] = fail_second_day_route
    document = run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes")

    # 실패한 2일차만 다시 실행하면 실패 기록이 새 계획으로 바뀐다
    services.llm.responses["route_optimization"] = route_optimization_response
    routes = load(run_stages(document, services, "routes", days=[2]), "routes")

    assert routes["failed_route_days"] == []
    assert [plan.daily_input.day for plan in routes["assigned_daily_plans"]] == [1, 2, 3]


def test_schedule_stage_recalculates_only_selected_days(trip_input, services):
    document = run_stages(
        new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes", "schedule",
    )
    before = load(document, "schedule")
    services.transit.calls.clear()

    after = load(run_stages(document, services, "schedule", days=[3]), "schedule")

    # 3일차 구간만 다시 조회하고, 1·2일차 시간표는 그대로 둔다
    assert {departure_at.date() for _, _, departure_at in services.transit.calls} == {date(2027, 1, 17)}
    assert [route.day for route in after["daily_routes"]] == [1, 2, 3]
    assert after["daily_routes"][:2] == before["daily_routes"][:2]


def test_schedule_stage_drops_old_schedule_of_day_without_route_plan(trip_input, services):
    document = run_stages(
        new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes", "schedule",
    )

    # 2일차만 동선을 다시 짰는데 실패하면 예전 2일차 계획은 실패 기록으로 바뀐다
    services.llm.responses["route_optimization"] = fail_second_day_route
    document = run_stages(document, services, "routes", days=[2])
    routes = load(document, "routes")

    assert [plan.daily_input.day for plan in routes["assigned_daily_plans"]] == [1, 3]
    assert [(item.day, item.reason) for item in routes["failed_route_days"]] == [(2, ROUTE_DAY_FAILURE_REASON)]
    # 시간표는 C를 다시 실행하기 전까지 예전 2일차를 그대로 둔다
    assert [route.day for route in load(document, "schedule")["daily_routes"]] == [1, 2, 3]

    schedule = load(run_stages(document, services, "schedule"), "schedule")

    # 2일차는 B 계획이 없어 시간표를 만들 수 없으므로 예전 시간표만 지운다
    assert [route.day for route in schedule["daily_routes"]] == [1, 3]
    assert schedule["failed_schedule_days"] == []


def test_stage_runs_carry_trace_name_and_metadata(trip_input, services):
    # 실행 설정의 이름·메타데이터가 단계마다 trace의 최상위 실행에 붙는다
    recorder = RootRunRecorder()
    document = new_trip_document(trip_input.model_dump(mode="json"))

    for stage in ("places", "routes", "schedule"):
        document = run_stages(
            document, services, stage,
            config={"run_name": f"{stage} 실행", "metadata": {"trip_id": "trip-1"}, "callbacks": [recorder]},
        )

    assert [(name, metadata["trip_id"]) for name, metadata in recorder.roots] == [
        ("places 실행", "trip-1"), ("routes 실행", "trip-1"), ("schedule 실행", "trip-1"),
    ]


def test_route_stage_uses_edited_places_document(trip_input, services):
    # 사용자가 2일차 구로몬 시장을 1일차로 옮기고 도시가 비어 있는 상태로 저장한 문서
    document = run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places")
    places = load(document, "places")
    moved = places.days[1].places.pop(1).model_copy(update={"city": None})
    places.days[0].places.append(moved)
    document = document.model_copy(
        update={"places": STAGE_OUTPUT_ADAPTERS["places"].dump_python(places, mode="json")},
    )

    inputs = load(run_stages(document, services, "routes"), "routes")["daily_route_inputs"]

    assert [[stop.place_id for stop in item.stops] for item in inputs] == [
        ["pid-dotonbori", "pid-kuromon"], ["pid-castle", "pid-shinsaibashi"], ["pid-ebisubashi"],
    ]
    # 도시가 없는 관광지는 권장 도시 방문 순서에서 빠지고, 동선 최적화 프롬프트에는 "미확인"으로 들어간다
    assert [item.city_order for item in inputs] == [["오사카시"], ["오사카시"], ["오사카시"]]
    first_day_prompt = next(
        prompt for prompt in services.llm.prompts["route_optimization"] if "여행 날짜: 2027-01-15" in prompt
    )
    kuromon_block = first_day_prompt.split("관광지명: 구로몬 시장", 1)[1].split("관광지 번호:", 1)[0]
    assert "도시: 미확인" in kuromon_block


def test_changed_route_days_compare_places_with_route_inputs(trip_input, services):
    document = run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes")
    itm = services.airports.list_candidates()[0].model_dump(exclude={"airport_code"})

    def changed(edit) -> list[int]:
        # 동선을 만든 뒤 장소 문서를 고쳐 저장한 문서에서 동선을 다시 만들 날을 찾는다
        places = load(document, "places")
        edit(places)
        return find_changed_days(
            document.model_copy(update={"places": STAGE_OUTPUT_ADAPTERS["places"].dump_python(places, mode="json")}),
            "routes",
        )

    # 고치지 않았거나 그날 관광지 순서만 바꿨으면(B가 방문 순서를 다시 정한다) 바뀐 날이 없다
    assert changed(lambda places: None) == []
    assert changed(lambda places: places.days[1].places.reverse()) == []
    # 관광지를 다른 날로 옮기면 두 날이, 활동이나 도시를 바꾸면 그날이 바뀐다
    assert changed(lambda places: places.days[0].places.append(places.days[1].places.pop())) == [1, 2]
    assert changed(lambda places: setattr(places.days[2].places[0], "planned_activity", "야경 감상")) == [3]
    assert changed(lambda places: setattr(places.days[1].places[0], "city", None)) == [2]
    # 숙소는 모든 날의 출발이나 도착이고, 입국 공항은 첫날 출발, 출국 공항은 마지막 날 도착이다
    assert changed(
        lambda places: setattr(places, "hotel", places.hotel.model_copy(update={"place_id": "pid-hotel-2"})),
    ) == [1, 2, 3]
    assert changed(lambda places: setattr(places, "arrival_airport", ArrivalAirportInfo(**itm))) == [1]
    assert changed(lambda places: setattr(places, "departure_airport", DepartureAirportInfo(**itm))) == [3]

    # 권장 도시 순서는 관광지의 도시에서 나오는 값이라, 동선 입력의 순서가 달라도(예전 여행은 A의 도시 계획) 바뀐 날이 아니다
    routes = load(document, "routes")
    routes["daily_route_inputs"][0].city_order = ["교토시", "오사카시"]
    old = document.model_copy(update={"routes": STAGE_OUTPUT_ADAPTERS["routes"].dump_python(routes, mode="json")})
    assert find_changed_days(old, "routes") == []


def test_route_stage_fills_blank_activities_of_run_days(trip_input, services):
    # 1일차와 3일차 관광지 하나씩의 활동을 비워 저장한 뒤 1일차 동선만 다시 만든다
    document = run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes")
    places = load(document, "places")
    places.days[0].places[0].planned_activity = ""
    places.days[2].places[0].planned_activity = ""
    document = document.model_copy(update={"places": STAGE_OUTPUT_ADAPTERS["places"].dump_python(places, mode="json")})

    outcome = run_stage("routes", document, [1], services, lambda done_days, total_days: None, {})

    # 계산하는 1일차의 빈 활동만 채워 장소 문서로 돌려주고, 그 활동으로 동선을 계산한다
    filled = STAGE_OUTPUT_ADAPTERS["places"].validate_python(outcome.places)
    assert (filled.days[0].places[0].planned_activity, filled.days[2].places[0].planned_activity) == ("테스트 활동 1", "")
    first_day = next(item for item in load(document.model_copy(update={"routes": outcome.result}), "routes")["daily_route_inputs"] if item.day == 1)
    assert next(stop for stop in first_day.stops if stop.place_id == filled.days[0].places[0].place_id).planned_activity == "테스트 활동 1"

    # 동선 결과와 채운 장소를 함께 저장하면 1일차는 바뀐 날이 아니고, 아직 빈 3일차만 바뀐 날이다
    saved = document.model_copy(update={"places": outcome.places, "routes": outcome.result})
    assert find_changed_days(saved, "routes") == [3]
    # 계산하는 날에 빈 활동이 없으면 장소 문서를 돌려주지 않는다
    assert run_stage("routes", saved, [1], services, lambda done_days, total_days: None, {}).places is None


def test_changed_schedule_days_compare_route_plans_with_schedule(trip_input, services, monkeypatch):
    document = run_stages(
        new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes", "schedule",
    )
    routes, schedule = load(document, "routes"), load(document, "schedule")

    # 시간표에는 그 시간표를 만든 동선 계획의 하루 입력이 함께 저장되고, 동선을 다시 짜지 않았으면 바뀐 날이 없다
    assert [route.daily_input for route in schedule["daily_routes"]] == [
        plan.daily_input for plan in routes["assigned_daily_plans"]
    ]
    assert find_changed_days(document, "schedule") == []

    # 2일차 동선을 다시 짜 계획이 달라지면 2일차 시간표가 지금 동선을 반영하지 않는다
    def respond(prompt: str) -> dict:
        return {**route_optimization_response(prompt), "reason": "다시 계산한 동선"}

    services.llm.responses["route_optimization"] = respond
    assert find_changed_days(run_stages(document, services, "routes", days=[2]), "schedule") == [2]

    # 2일차 동선이 실패하면 예전 2일차 시간표를 지워야 하고, C로 지운 뒤에는 바뀐 날이 없다
    services.llm.responses["route_optimization"] = fail_second_day_route
    failed = run_stages(document, services, "routes", days=[2])
    assert find_changed_days(failed, "schedule") == [2]
    assert find_changed_days(run_stages(failed, services, "schedule", days=[2]), "schedule") == []

    # 3일차 시간표가 실패하면 그날은 시간표가 없어 바뀐 날이다
    services.llm.responses["route_optimization"] = route_optimization_response
    lookup = services.transit.lookup

    def failing_lookup(origin, destination, departure_at):
        if departure_at.date() == date(2027, 1, 17):
            raise RuntimeError("교통 조회 오류")
        return lookup(origin, destination, departure_at)

    monkeypatch.setattr(services.transit, "lookup", failing_lookup)
    assert find_changed_days(run_stages(document, services, "schedule", days=[3]), "schedule") == [3]
