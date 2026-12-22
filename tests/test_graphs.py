"""가짜 서비스로 여행 문서에서 A(장소 계획) → B(동선 계획) → C(시간표)를 한 단계씩 실행."""

from collections import Counter
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

from langchain_core.callbacks import BaseCallbackHandler

from backend.graphs.context import GraphContext
from backend.graphs.pipeline import DAILY_ROUTES, find_changed_schedule_days, run_stage
from backend.graphs.place_stage import place_stage_graph
from backend.graphs.route_stage import ROUTE_DAY_FAILURE_REASON
from backend.graphs.schedule_stage import SCHEDULE_DAY_FAILURE_REASON
from backend.models.itinerary import Itinerary, StopStay
from backend.models.places import ArrivalAirportInfo, DepartureAirportInfo, HotelInfo
from backend.models.schedule import DailyRouteResult
from backend.models.trip_document import TripDocument
from backend.models.trip_input import ManualTripInput
from tests.fakes import (
    PLACES,
    fail_second_day_route,
    itinerary_day,
    meal_stop,
    new_trip_document,
    place_planning_response,
    route_optimization_response,
    visit_stop,
)


def run_stages(
    document: TripDocument,
    services,
    *stages: str,
    days: list[int] | None = None,
    progress: list | None = None,
    config: dict | None = None,
) -> TripDocument:
    """단계를 차례로 실행하고 바뀐 칸을 문서에 넣는다. 저장소 없이 문서만 바꾼다."""
    progress = [] if progress is None else progress
    for stage in stages:
        updates = run_stage(
            stage, document, days, services,
            lambda done_days, total_days: progress.append((stage, done_days, total_days)),
            config or {},
        )
        document = document.model_copy(update=updates)
    return document


def itinerary_of(document: TripDocument) -> Itinerary:
    return Itinerary.model_validate(document.itinerary)


def edited(document: TripDocument, edit) -> TripDocument:
    # 일정을 고쳐 저장한 문서
    itinerary = itinerary_of(document)
    edit(itinerary)
    return document.model_copy(update={"itinerary": itinerary.model_dump(mode="json")})


def daily_routes(document: TripDocument) -> list[DailyRouteResult]:
    return DAILY_ROUTES.validate_python(document.schedule["daily_routes"])


def visit_ids(itinerary: Itinerary) -> list[list[str]]:
    return [[stop.place_id for stop in day.visits()] for day in itinerary.days]


def fail_lookup_on(services, monkeypatch, failing_date: date) -> None:
    # 그 날짜의 교통 조회만 오류를 낸다
    lookup = services.transit.lookup

    def failing_lookup(origin, destination, departure_at):
        if departure_at.date() == failing_date:
            raise RuntimeError("교통 조회 오류")
        return lookup(origin, destination, departure_at)

    monkeypatch.setattr(services.transit, "lookup", failing_lookup)


class RootRunRecorder(BaseCallbackHandler):
    """그래프 실행마다 가장 바깥 실행(LangSmith trace의 최상위)의 이름과 메타데이터를 기록한다."""

    def __init__(self):
        self.roots: list[tuple] = []

    def on_chain_start(self, serialized, inputs, *, run_id, parent_run_id=None, metadata=None, **kwargs):
        if parent_run_id is None:
            self.roots.append((kwargs.get("name"), metadata))


def test_runs_each_stage_from_document(trip_input, services):
    progress = []
    planned = run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places", progress=progress)
    routed = run_stages(planned, services, "routes", progress=progress)
    document = run_stages(routed, services, "schedule", progress=progress)

    # A는 진행 일차가 없고, B·C는 시작할 때와 날짜별 작업이 끝날 때마다 알린다
    assert progress == [
        ("routes", 0, 3), ("routes", 1, 3), ("routes", 2, 3), ("routes", 3, 3),
        ("schedule", 0, 3), ("schedule", 1, 3), ("schedule", 2, 3), ("schedule", 3, 3),
    ]

    # A: 일정은 모든 일차를 담고, 요청 장소(R1)는 2일차 맨 앞에 온다. 머무는 시간은 기본 1시간이다. 숙소·공항을 고르지 않아
    # 숙박 권역 호텔과 LLM이 고른 공항을 쓰며, LLM 계획과 요청 장소 처리 기록은 A의 기록으로 남는다
    places = itinerary_of(planned)
    assert visit_ids(places) == [["pid-dotonbori"], ["pid-castle", "pid-kuromon", "pid-shinsaibashi"], ["pid-ebisubashi"]]
    stops = [stop for day in places.days for stop in day.stops]
    assert [(stop.place_id, stop.request_id) for stop in stops if stop.request_id] == [("pid-castle", "R1")]
    assert {(stop.kind, stop.added_by, stop.stay.minutes, stop.stay.source) for stop in stops} == {("attraction", "ai", 60, "default")}
    assert len({stop.id for stop in stops}) == len(stops)
    assert places.hotel.place_id == "pid-hotel"
    assert places.arrival_airport.place_id == "pid-kix"
    assert places.ai_notes.requested_place_exclusions == []
    assert [plan.day for plan in places.ai_notes.day_city_plans] == [1, 2, 3]

    # B: 순서에 점심·저녁 식당과 시각을 넣고, 머무는 시간을 조사한 시간(45분 → 50분)으로 바꾼다
    routes = itinerary_of(routed)
    assert [[(meal.meal_type, meal.planned_start, meal.restaurant is not None) for meal in day.meals()] for day in routes.days] == [
        [("lunch", "12:00", True), ("dinner", "18:00", True)],
    ] * 3
    assert {(stop.stay.minutes, stop.stay.source) for day in routes.days for stop in day.visits()} == {(50, "ai")}
    assert [(day.ai_routed, day.route_failure) for day in routes.days] == [(True, None)] * 3

    # C: 일정의 순서대로 이동부터 시작하는 시간표를 만들고 일정은 바꾸지 않는다
    assert document.itinerary == routed.itinerary
    assert document.schedule["failed_schedule_days"] == []
    results = daily_routes(document)
    assert [route.day for route in results] == [1, 2, 3]
    for route, day in zip(results, routes.days, strict=True):
        assert [leg.destination.activity_type for leg in route.transit_legs] == [
            "meal" if stop.kind == "meal" else "visit" for stop in day.stops
        ] + ["end"]
        assert route.daily_schedule[0].type == "move"
    # 조회한 구간에는 고르지 않은 경로까지 모두 남는다. 이동을 생략한 구간은 조회하지 않아 없다
    legs = [leg for route in results for leg in route.transit_legs]
    assert {(leg.move_skipped, len(leg.transit.routes)) for leg in legs} == {(False, 2), (True, 0)}
    # B가 관광지마다 조회한 영업시간이 표에 남아, C는 같은 곳을 다시 조회하지 않는다
    assert sorted(services.place_opening_hours.lookups) == sorted(stop.place_id for stop in stops)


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
    progress = []

    document = run_stages(
        new_trip_document(trip.model_dump(mode="json")), services, "places", "routes", "schedule", progress=progress,
    )

    # 이동만 하는 날도 일정에 빈 일차로 들어 있다. 동선은 2일차만, 시간표는 이동만 하는 날까지 모두 만든다
    assert [len(day.stops) for day in itinerary_of(document).days] == [0, 5, 0]
    assert [day.ai_routed for day in itinerary_of(document).days] == [False, True, False]
    assert len(services.llm.prompts["route_optimization"]) == 1
    assert (("routes", 0, 1) in progress, ("schedule", 0, 3) in progress) == (True, True)

    tokyo = ZoneInfo("Asia/Tokyo")
    first, _, last = daily_routes(document)
    # 1일차: 22:00에 공항을 출발해 숙소로 이동만 한다
    assert [block.type for block in first.daily_schedule] == ["move"]
    assert first.transit_legs[0].requested_departure_at == datetime(2027, 1, 15, 22, 0, tzinfo=tokyo)
    # 3일차: 08:30 공항 도착 마감에서 추정 62분과 여유 30분을 빼 06:50에 숙소를 출발한다
    assert [block.type for block in last.daily_schedule] == ["move"]
    assert last.transit_legs[0].requested_departure_at == datetime(2027, 1, 17, 6, 50, tzinfo=tokyo)
    assert (last.transit_legs[0].origin.place.place_type, last.transit_legs[0].destination.place.place_type) == (
        "hotel", "airport",
    )


def test_failed_route_day_keeps_its_order_and_still_gets_schedule(trip_input, services):
    services.llm.responses["route_optimization"] = fail_second_day_route

    document = run_stages(
        new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes", "schedule",
    )

    itinerary = itinerary_of(document)
    # 실패한 2일차는 장소 계획의 순서 그대로이고 식사가 없다. 나머지 날은 동선대로 바뀐다
    assert [(day.ai_routed, day.route_failure) for day in itinerary.days] == [
        (True, None), (False, ROUTE_DAY_FAILURE_REASON), (True, None),
    ]
    assert [len(day.meals()) for day in itinerary.days] == [2, 0, 2]
    assert visit_ids(itinerary)[1] == ["pid-castle", "pid-kuromon", "pid-shinsaibashi"]
    # 시간표는 AI 동선이 없는 날도 일정의 순서대로 만든다
    assert [route.day for route in daily_routes(document)] == [1, 2, 3]
    assert document.schedule["failed_schedule_days"] == []


def test_failed_schedule_day_does_not_stop_other_days(trip_input, services, monkeypatch):
    # 3일차 교통 조회에서 오류가 나면 그날 시간표만 실패한다
    fail_lookup_on(services, monkeypatch, date(2027, 1, 17))

    document = run_stages(
        new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes", "schedule",
    )

    assert document.schedule["failed_schedule_days"] == [{"day": 3, "reason": SCHEDULE_DAY_FAILURE_REASON}]
    assert [route.day for route in daily_routes(document)] == [1, 2]


def test_route_stage_recalculates_only_selected_days(trip_input, services):
    document = run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes")
    before = itinerary_of(document)
    services.llm.prompts["route_optimization"].clear()
    services.stay_time.prompts.clear()
    services.place_opening_hours.lookups.clear()
    progress = []

    after = itinerary_of(run_stages(document, services, "routes", days=[2], progress=progress))

    # 2일차만 동선을 다시 짜고, 1·3일차는 그대로 둔다
    assert len(services.llm.prompts["route_optimization"]) == 1
    assert progress == [("routes", 0, 1), ("routes", 1, 1)]
    assert [after.days[index] for index in (0, 2)] == [before.days[index] for index in (0, 2)]
    # 이미 조사한 머무는 시간과 조회한 영업시간은 다시 쓰고, 묻지 않는다
    assert (services.stay_time.prompts, services.place_opening_hours.lookups) == ([], [])

    # 그대로 둔 날의 식당을 세고 2일차를 배정하므로, 여행 전체에서 세 식당을 두 번씩 쓴다
    usage = Counter(meal.restaurant.google_place_id for day in after.days for meal in day.meals())
    assert usage == {"g-1": 2, "g-2": 2, "g-3": 2}


def test_route_stage_retry_replaces_failed_day(trip_input, services):
    services.llm.responses["route_optimization"] = fail_second_day_route
    document = run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes")

    # 실패한 2일차만 다시 실행하면 실패 기록이 새 계획으로 바뀐다
    services.llm.responses["route_optimization"] = route_optimization_response
    itinerary = itinerary_of(run_stages(document, services, "routes", days=[2]))

    assert [(day.ai_routed, day.route_failure, len(day.meals())) for day in itinerary.days] == [(True, None, 2)] * 3


def test_schedule_stage_recalculates_only_selected_days(trip_input, services, monkeypatch):
    document = run_stages(
        new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes", "schedule",
    )
    before = daily_routes(document)
    services.transit.calls.clear()

    after = run_stages(document, services, "schedule", days=[3])

    # 3일차 구간만 다시 조회하고, 1·2일차 시간표는 그대로 둔다
    assert {departure_at.date() for _, _, departure_at in services.transit.calls} == {date(2027, 1, 17)}
    assert [route.day for route in daily_routes(after)] == [1, 2, 3]
    assert daily_routes(after)[:2] == before[:2]

    # 다시 만들다 실패한 날은 예전 시간표를 지우고 실패한 날로 남기며, 다시 만들면 실패 기록이 사라진다
    with monkeypatch.context() as patched:
        fail_lookup_on(services, patched, date(2027, 1, 17))
        failed = run_stages(after, services, "schedule", days=[3])
    assert [route.day for route in daily_routes(failed)] == [1, 2]
    assert [item["day"] for item in failed.schedule["failed_schedule_days"]] == [3]
    retried = run_stages(failed, services, "schedule", days=[3])
    assert ([route.day for route in daily_routes(retried)], retried.schedule["failed_schedule_days"]) == ([1, 2, 3], [])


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


def test_route_stage_uses_edited_itinerary(trip_input, services):
    # 사용자가 2일차 구로몬 시장을 1일차로 옮기고 도시가 비어 있는 상태로 저장했다
    def move_kuromon(itinerary: Itinerary) -> None:
        moved = itinerary.days[1].stops.pop(1)
        itinerary.days[0].stops.append(moved.model_copy(update={"city": None}))

    document = edited(
        run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places"), move_kuromon,
    )

    routed = itinerary_of(run_stages(document, services, "routes"))

    assert visit_ids(routed) == [["pid-dotonbori", "pid-kuromon"], ["pid-castle", "pid-shinsaibashi"], ["pid-ebisubashi"]]
    # 도시가 없는 관광지는 동선 최적화 프롬프트에 "미확인"으로 들어간다
    first_day_prompt = next(
        prompt for prompt in services.llm.prompts["route_optimization"] if "여행 날짜: 2027-01-15" in prompt
    )
    kuromon_block = first_day_prompt.split("관광지명: 구로몬 시장", 1)[1].split("관광지 번호:", 1)[0]
    assert "도시: 미확인" in kuromon_block


def test_route_stage_keeps_chosen_restaurant_and_edited_times(trip_input, services):
    # 동선을 만든 뒤 2일차 저녁에 지도에서 고른 식당을 넣고, 신사이바시의 머무는 시간을 직접 고쳤다
    document = run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes")

    def choose(itinerary: Itinerary) -> None:
        stops = itinerary.days[1].stops
        stops[-1] = meal_stop("dinner", None, "pid-map", minutes=120, source="user")
        stops[-2] = stops[-2].model_copy(update={"stay": StopStay(minutes=30, source="user")})

    document = edited(document, choose)
    day = itinerary_of(run_stages(document, services, "routes", days=[2])).days[1]

    last_visit, dinner = day.stops[-2:]
    assert (last_visit.place_id, last_visit.stay.minutes, last_visit.stay.source) == ("pid-shinsaibashi", 30, "user")
    assert (dinner.restaurant.google_place_id, dinner.chosen, dinner.planned_start, dinner.stay.minutes) == (
        "pid-map", True, "18:00", 120,
    )


def test_route_stage_fills_blank_activities_of_run_days(trip_input, services):
    # 1일차와 3일차 관광지 하나씩의 활동을 비워 저장한 뒤 1일차 동선만 다시 만든다
    def clear_activities(itinerary: Itinerary) -> None:
        for index in (0, 2):
            itinerary.days[index].stops[0].planned_activity = ""

    document = edited(
        run_stages(new_trip_document(trip_input.model_dump(mode="json")), services, "places"), clear_activities,
    )

    routed = itinerary_of(run_stages(document, services, "routes", days=[1]))

    # 계산하는 1일차의 빈 활동만 채우고, 그 활동으로 관람 시간을 조사한다
    assert [day.visits()[0].planned_activity for day in routed.days] == ["테스트 활동 1", "성 외관 산책", ""]
    assert "테스트 활동 1" in services.stay_time.prompts[0]


def manual_document() -> TripDocument:
    # 직접 만든 2박 3일 일정. 1일차만 장소가 있고 3일차는 비어 있다
    trip_input = ManualTripInput(
        prefecture="오사카", entry_date=date(2027, 1, 15), departure_date=date(2027, 1, 17),
        entry_time=time(10, 0), departure_time=time(22, 0), daily_start_time=time(9, 0), daily_end_time=time(21, 0),
    )
    airport = dict(place_name="간사이 국제공항", place_id="pid-kix", latitude=34.4320, longitude=135.2304, address="공항 주소")
    itinerary = Itinerary(
        days=[
            itinerary_day(1, visit_stop("pid-a"), visit_stop("pid-b"), meal_stop("dinner", "1")),
            itinerary_day(2, visit_stop("pid-c", minutes=120, source="user")),
            itinerary_day(3),
        ],
        hotel=HotelInfo(**PLACES["난바역 주변 호텔"]),
        arrival_airport=ArrivalAirportInfo(**airport), departure_airport=DepartureAirportInfo(**airport),
    )
    return new_trip_document(trip_input.model_dump(mode="json"), "manual").model_copy(
        update={"itinerary": itinerary.model_dump(mode="json")},
    )


def test_schedule_is_made_without_ai(services):
    document = run_stages(manual_document(), services, "schedule")

    # AI를 부르지 않고 일정의 순서와 머무는 시간 그대로 시간표를 만든다. 빈 날도 출발지에서 도착지로 이동한다
    assert all(prompts == [] for prompts in services.llm.prompts.values())
    assert services.stay_time.prompts == []
    first, second, third = daily_routes(document)
    assert [(block.title, block.minutes) for block in first.daily_schedule if block.type in ("visit", "meal")] == [
        ("pid-a", 60), ("pid-b", 60), ("식당 1", 60),
    ]
    assert [(block.title, block.minutes) for block in second.daily_schedule if block.type == "visit"] == [("pid-c", 120)]
    assert [block.type for block in third.daily_schedule] == ["move"]
    assert find_changed_schedule_days(document) == []


def test_changed_schedule_days_compare_itinerary_with_schedule(trip_input, services, monkeypatch):
    document = run_stages(
        new_trip_document(trip_input.model_dump(mode="json")), services, "places", "routes", "schedule",
    )
    itm = services.airports.list_candidates()[0].model_dump(exclude={"airport_code"})

    def changed(edit) -> list[int]:
        return find_changed_schedule_days(edited(document, edit))

    # 고치지 않았거나 할 일만 고쳤으면 시간표를 다시 만들 날이 없다
    assert find_changed_schedule_days(document) == []
    assert changed(lambda itinerary: setattr(itinerary.days[2].stops[0], "planned_activity", "야경 감상")) == []
    # 순서나 머무는 시간을 바꾸면 그날, 장소를 다른 날로 옮기면 두 날이다
    assert changed(lambda itinerary: itinerary.days[1].stops.reverse()) == [2]
    assert changed(lambda itinerary: setattr(itinerary.days[2].stops[0], "stay", StopStay(minutes=90, source="user"))) == [3]
    assert changed(lambda itinerary: itinerary.days[0].stops.append(itinerary.days[1].stops.pop())) == [1, 2]
    # 숙소는 모든 날의 출발이나 도착이고, 입국 공항은 첫날 출발, 출국 공항은 마지막 날 도착이다. 비우면 모든 날이다
    assert changed(
        lambda itinerary: setattr(itinerary, "hotel", itinerary.hotel.model_copy(update={"place_id": "pid-hotel-2"})),
    ) == [1, 2, 3]
    assert changed(lambda itinerary: setattr(itinerary, "arrival_airport", ArrivalAirportInfo(**itm))) == [1]
    assert changed(lambda itinerary: setattr(itinerary, "departure_airport", DepartureAirportInfo(**itm))) == [3]
    assert changed(lambda itinerary: setattr(itinerary, "hotel", None)) == [1, 2, 3]

    # 입국 시각을 바꾸면 첫날, 하루 시작 시각을 바꾸면 나머지 날이 바뀐다
    def with_input(**fields) -> TripDocument:
        return document.model_copy(update={"input": {**document.input, **fields}})

    assert find_changed_schedule_days(with_input(entry_time="11:00:00")) == [1]
    assert find_changed_schedule_days(with_input(daily_start_time="10:00:00")) == [2, 3]

    # 3일차 시간표가 실패하면 그날은 시간표가 없어 다시 만들 날이다
    fail_lookup_on(services, monkeypatch, date(2027, 1, 17))
    assert find_changed_schedule_days(run_stages(document, services, "schedule", days=[3])) == [3]
