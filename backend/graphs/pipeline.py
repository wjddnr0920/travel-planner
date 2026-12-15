"""여행 문서로 A·B·C 중 한 단계를 실행하고, 앞 단계 결과가 바뀐 뒤 다음 단계를 다시 만들 날을 찾는다.

실행 한 번에 한 단계만 실행한다. 단계 입력은 저장된 여행 문서의 JSON을 단계 출력 형식으로 다시 읽어 만든다.
A 결과는 편집용 장소 문서로 바꿔 저장하고, B 입력은 그 장소 문서에서 만든다.
B·C는 AI 계획과 직접 일정을 같은 동선 계획 입력(기간·하루 활동 시간·페이스)으로 읽는다.
B·C는 지정한 일차만 다시 계산하고, 문서의 기존 결과에서 그 일차의 항목만 새 결과로 바꾼다.
날짜를 지정하지 않으면 모든 일차를 계산해 결과 전체를 바꾼다. 노드는 DB를 모른다.
B가 빈 활동을 채우면 채운 장소 문서도 함께 돌려줘, 실행기가 동선 결과와 같이 저장한다.
실행 설정(config)은 그래프에 그대로 넘겨, LangSmith trace에 실행 이름과 메타데이터가 붙게 한다.
"""

from collections.abc import Callable
from dataclasses import replace
from typing import Any, Literal, NamedTuple, TypeVar

from langchain_core.runnables import RunnableConfig
from langgraph.graph.state import CompiledStateGraph
from pydantic import TypeAdapter

from backend.graphs.context import GraphContext
from backend.graphs.nodes.daily_inputs import build_daily_route_inputs_node
from backend.graphs.place_stage import place_stage_graph
from backend.graphs.route_stage import route_stage_graph
from backend.graphs.schedule_stage import schedule_stage_graph
from backend.graphs.state import (
    PlaceStageOutput,
    RouteStageInput,
    RouteStageOutput,
    ScheduleStageOutput,
)
from backend.models.places import DayPlaces, PlaceAiNotes, PlacesDocument, TripPlace
from backend.models.routes import AssignedDailyPlan, DailyRouteInput
from backend.models.trip_document import RunStage, TripDocument
from backend.models.trip_input import ManualTripInput, RoutePlanningInput, TravelPlanningInput
from backend.services.container import Services

# 단계 결과를 문서에 저장할 JSON으로 바꾸고, 저장된 JSON을 다음 단계 입력이나 합칠 기존 결과로 다시 읽는다
STAGE_OUTPUT_ADAPTERS = {
    "places": TypeAdapter(PlacesDocument),
    "routes": TypeAdapter(RouteStageOutput),
    "schedule": TypeAdapter(ScheduleStageOutput),
}

# 아직 결과가 없는 단계를 처음 실행할 때 합칠 빈 결과
EMPTY_ROUTES: RouteStageOutput = {"daily_route_inputs": [], "assigned_daily_plans": [], "failed_route_days": []}
EMPTY_SCHEDULE: ScheduleStageOutput = {"daily_routes": [], "failed_schedule_days": []}

# B·C에서 끝난 일차 수와 이번 실행이 계산하는 일차 수를 받는다
ProgressCallback = Callable[[int, int], None]

# 일차별 결과 항목(동선 입력·배정 결과·시간표·실패한 날)
ItemT = TypeVar("ItemT")


def stream_stage(
    graph: CompiledStateGraph,
    graph_input: dict[str, Any],
    context: GraphContext,
    config: RunnableConfig,
    output_keys: list[str],
    worker_node: str,
    on_day_finished: Callable[[int], None],
) -> dict[str, Any]:
    """그래프를 스트리밍으로 실행해 날짜별 작업이 끝날 때마다 알리고, 마지막 상태에서 출력만 골라 돌려준다."""
    done_days = 0
    state: dict[str, Any] = {}

    for mode, chunk in graph.stream(
        graph_input,
        config=config,
        context=context,
        stream_mode=["updates", "values"],
    ):
        # 날짜별 작업(Send)은 성공·실패와 관계없이 끝날 때마다 갱신을 하나씩 보낸다
        if mode == "updates" and worker_node in chunk:
            done_days += 1
            on_day_finished(done_days)
        elif mode == "values":
            state = chunk

    return {key: state[key] for key in output_keys}


def replace_days(
    previous: list[ItemT],
    new: list[ItemT],
    days: list[int],
    day_of: Callable[[ItemT], int],
) -> list[ItemT]:
    """기존 결과에서 이번에 계산한 일차의 항목을 새 결과로 바꾸고 일차순으로 정렬한다."""
    kept = [item for item in previous if day_of(item) not in days]
    return sorted(kept + new, key=day_of)


def route_planning_input(document: TripDocument) -> RoutePlanningInput:
    """B·C가 쓰는 동선 계획 입력. AI 계획은 여행 입력을 그대로 읽고, 직접 일정은 정한 날짜와 AI 설정으로 만든다.

    직접 일정은 날짜와 AI 설정을 정해 단계를 확정한 뒤에만 B·C를 실행하므로 둘 다 있다.
    """
    if document.mode == "ai":
        return RoutePlanningInput.model_validate(document.input)
    return ManualTripInput.model_validate(document.input).route_planning_input()


def resolve_days(trip_input: RoutePlanningInput, days: list[int] | None) -> list[int]:
    """날짜를 지정하지 않은 실행은 모든 일차를 계산한다."""
    if days is None:
        return [trip_day.day for trip_day in trip_input.trip_days()]
    return days


def to_places_document(trip_input: TravelPlanningInput, output: PlaceStageOutput) -> PlacesDocument:
    """A 결과를 편집용 장소 문서로 바꾼다.

    매핑한 관광지는 일차별로 나누고(이동만 하는 날은 빈 목록), 그 밖의 결과는 A의 기록으로 옮긴다.
    한 일차 안의 관광지 순서는 A가 정한 순서 그대로다.
    """
    places_by_day: dict[int, list[TripPlace]] = {trip_day.day: [] for trip_day in trip_input.trip_days()}
    for place in output["google_maps_places"]:
        places_by_day[place.day].append(TripPlace(**place.model_dump(exclude={"day", "search_name"})))

    return PlacesDocument(
        days=[DayPlaces(day=day, places=places) for day, places in places_by_day.items()],
        hotel=output["hotel_info"],
        arrival_airport=output["arrival_airport_info"],
        departure_airport=output["departure_airport_info"],
        ai_notes=PlaceAiNotes(**{key: output[key] for key in PlaceAiNotes.model_fields}),
    )


def run_place_stage(
    document: TripDocument,
    context: GraphContext,
    config: RunnableConfig,
) -> PlacesDocument:
    """여행 입력으로 도시·관광지·숙소·공항을 정하고 편집용 장소 문서로 돌려준다. 일차를 나누지 않고 전체를 계획한다."""
    trip_input = TravelPlanningInput.model_validate(document.input)
    output = place_stage_graph.invoke(trip_input.model_dump(), config=config, context=context)
    return to_places_document(trip_input, output)


def build_route_stage_input(
    document: TripDocument,
    places: PlacesDocument,
    days: list[int],
    kept_assigned_plans: list[AssignedDailyPlan],
    replaced_assigned_plans: list[AssignedDailyPlan],
) -> RouteStageInput:
    """B 입력: 동선 계획 입력 + 장소 문서의 일차별 장소·숙소·공항 + 계획할 일차 + 기존 배정 결과.

    AI 계획의 장소 문서는 숙소·공항을 비울 수 없고(장소 저장에서 확인), 직접 일정은 숙소·공항을 정해야 단계를 확정할 수 있다.
    기존 배정 결과는 다시 계산하지 않는 날(식당 사용 횟수)과 다시 계산하는 날(사용자가 고른 식당)로 나눠 넘긴다.
    """
    available = {
        "manual": document.mode == "manual",
        **route_planning_input(document).model_dump(),
        "day_places": places.days,
        "hotel_info": places.hotel,
        "arrival_airport_info": places.arrival_airport,
        "departure_airport_info": places.departure_airport,
        "days": days,
        "kept_assigned_plans": kept_assigned_plans,
        "replaced_assigned_plans": replaced_assigned_plans,
    }
    return {key: available[key] for key in RouteStageInput.__annotations__}


def daily_input_key(daily_input: DailyRouteInput) -> dict[str, Any]:
    """바뀐 날을 가릴 때 비교하는 하루 입력.

    권장 도시 순서는 관광지의 도시에서 나오는 참고 값이라 빼고, 관광지는 B가 방문 순서를 다시 정하므로 순서 없이 비교한다.
    """
    key = daily_input.model_dump(exclude={"city_order", "stops"})
    key["stops"] = sorted((stop.model_dump() for stop in daily_input.stops), key=lambda stop: stop["place_id"])
    return key


def find_changed_route_days(document: TripDocument) -> list[int]:
    """동선을 다시 만들 일차를 찾는다: 장소가 바뀐 날과 동선이 실패한 날.

    장소가 바뀐 날은 지금 장소 문서로 만든 일차별 동선 입력이 지금 동선 결과를 만들 때 쓴 입력과 다른 날로,
    관광지(활동·도시 포함), 출발·도착 장소(숙소·공항), 일정 시각이 다르면 바뀐 날이다.
    동선이 실패한 날은 장소가 그대로여도 넣는다(시간표가 실패한 날을 넣는 find_changed_schedule_days와 맞춘다).
    동선 결과가 있는 문서에만 쓴다. 동선을 처음 계산할 때 모든 일차를 계산하므로 동선 결과에는 모든 일차의 입력이 있다.
    """
    places = STAGE_OUTPUT_ADAPTERS["places"].validate_python(document.places)
    routes = STAGE_OUTPUT_ADAPTERS["routes"].validate_python(document.routes)

    current = build_daily_route_inputs_node(
        build_route_stage_input(document, places, resolve_days(route_planning_input(document), None), [], []),
    )["daily_route_inputs"]
    used = {daily_input.day: daily_input_key(daily_input) for daily_input in routes["daily_route_inputs"]}
    failed_days = {failure.day for failure in routes["failed_route_days"]}

    return [
        daily_input.day
        for daily_input in current
        if daily_input_key(daily_input) != used[daily_input.day] or daily_input.day in failed_days
    ]


def find_changed_schedule_days(document: TripDocument) -> list[int]:
    """시간표가 지금 동선 계획을 반영하지 않는 일차를 찾는다.

    동선 계획이 있는 날은 시간표를 만든 계획(하루 입력·관람 정보·방문 순서·식당)이 지금 계획과 다르거나
    시간표가 없으면 바뀐 날이다. 시간표가 실패한 날은 그때 쓴 계획이 남지 않아 시간표가 없는 날로 본다.
    동선 계획이 없는 날(동선 실패)은 예전 시간표나 시간표 실패 기록이 남아 있으면 바뀐 날이고, C가 그 기록을 지운다.
    시간표 결과가 있는 문서에만 쓴다.
    """
    trip_input = route_planning_input(document)
    routes = STAGE_OUTPUT_ADAPTERS["routes"].validate_python(document.routes)
    schedule = STAGE_OUTPUT_ADAPTERS["schedule"].validate_python(document.schedule)

    plan_fields = set(AssignedDailyPlan.model_fields)
    plans = {plan.daily_input.day: plan.model_dump() for plan in routes["assigned_daily_plans"]}
    used_plans = {route.day: route.model_dump(include=plan_fields) for route in schedule["daily_routes"]}
    failed_days = {failure.day for failure in schedule["failed_schedule_days"]}

    return [
        day
        for day in resolve_days(trip_input, None)
        if plans.get(day) != used_plans.get(day) or (day not in plans and day in failed_days)
    ]


def find_changed_days(document: TripDocument, stage: Literal["routes", "schedule"]) -> list[int]:
    """앞 단계 결과가 바뀌어 다시 만들어야 하는 B·C의 일차를 찾는다. 그 단계 결과가 있는 문서에만 쓴다."""
    match stage:
        case "routes":
            return find_changed_route_days(document)
        case "schedule":
            return find_changed_schedule_days(document)


def run_route_stage(
    document: TripDocument,
    days: list[int] | None,
    context: GraphContext,
    config: RunnableConfig,
    on_progress: ProgressCallback,
) -> tuple[RouteStageOutput, PlacesDocument | None]:
    """확정된 장소 문서로 지정한 일차의 동선을 계획하고 문서의 기존 동선 결과와 합친다.

    그래프가 빈 활동을 채웠으면 채운 장소 문서를 함께 돌려주고, 채우지 않았으면 None을 돌려준다.
    """
    places = STAGE_OUTPUT_ADAPTERS["places"].validate_python(document.places)
    previous = STAGE_OUTPUT_ADAPTERS["routes"].validate_python(document.routes or EMPTY_ROUTES)
    run_days = resolve_days(route_planning_input(document), days)

    kept_assigned_plans = [
        plan for plan in previous["assigned_daily_plans"]
        if plan.daily_input.day not in run_days
    ]
    replaced_assigned_plans = [
        plan for plan in previous["assigned_daily_plans"]
        if plan.daily_input.day in run_days
    ]
    on_progress(0, len(run_days))
    result = stream_stage(
        route_stage_graph,
        build_route_stage_input(document, places, run_days, kept_assigned_plans, replaced_assigned_plans),
        context,
        config,
        [*RouteStageOutput.__annotations__, "day_places"],
        "run_daily_plan",
        lambda done_days: on_progress(done_days, len(run_days)),
    )
    filled_places = (
        None if result["day_places"] == places.days
        else places.model_copy(update={"days": result["day_places"]})
    )

    return {
        "daily_route_inputs": replace_days(
            previous["daily_route_inputs"], result["daily_route_inputs"], run_days,
            lambda item: item.day,
        ),
        "assigned_daily_plans": replace_days(
            previous["assigned_daily_plans"], result["assigned_daily_plans"], run_days,
            lambda plan: plan.daily_input.day,
        ),
        "failed_route_days": replace_days(
            previous["failed_route_days"], result["failed_route_days"], run_days,
            lambda failure: failure.day,
        ),
    }, filled_places


def run_schedule_stage(
    document: TripDocument,
    days: list[int] | None,
    context: GraphContext,
    config: RunnableConfig,
    on_progress: ProgressCallback,
) -> ScheduleStageOutput:
    """확정된 동선으로 지정한 일차의 시간표를 만들고 문서의 기존 시간표 결과와 합친다.

    지정한 일차 중 B 계획이 없는 날(B에서 실패한 날)은 시간표를 만들 수 없어 예전 시간표만 지운다.
    예전 시간표는 바뀌기 전 동선으로 만든 것이고, 그날이 실패했다는 기록은 B 결과에 남아 있다.
    """
    routes = STAGE_OUTPUT_ADAPTERS["routes"].validate_python(document.routes)
    previous = STAGE_OUTPUT_ADAPTERS["schedule"].validate_python(document.schedule or EMPTY_SCHEDULE)
    run_days = resolve_days(route_planning_input(document), days)

    plans = [plan for plan in routes["assigned_daily_plans"] if plan.daily_input.day in run_days]
    on_progress(0, len(plans))
    # 날짜별 작업이 교통 조회 하나(빌린 브라우저 하나)를 함께 쓰고, 단계가 끝나면 닫는다
    with context.services.transit.open_session() as transit:
        result = stream_stage(
            schedule_stage_graph,
            {"assigned_daily_plans": plans},
            replace(context, transit=transit),
            config,
            list(ScheduleStageOutput.__annotations__),
            "run_daily_schedule",
            lambda done_days: on_progress(done_days, len(plans)),
        )

    return {
        "daily_routes": replace_days(
            previous["daily_routes"], result["daily_routes"], run_days,
            lambda route: route.day,
        ),
        "failed_schedule_days": replace_days(
            previous["failed_schedule_days"], result["failed_schedule_days"], run_days,
            lambda failure: failure.day,
        ),
    }


class StageRunResult(NamedTuple):
    # 실행한 단계의 칼럼에 저장할 결과(JSON)
    result: dict[str, Any]
    # 동선 단계가 빈 활동을 채웠을 때 함께 저장할 장소 문서(JSON). 채우지 않았으면 None
    places: dict[str, Any] | None


def run_stage(
    stage: RunStage,
    document: TripDocument,
    days: list[int] | None,
    services: Services,
    on_progress: ProgressCallback,
    config: RunnableConfig,
) -> StageRunResult:
    """문서로 단계 하나를 실행하고, 문서에 저장할 단계 결과(JSON)를 돌려준다.

    days는 B·C에서 다시 계산할 일차이고 None이면 모든 일차다. A는 일차를 나누지 않아 진행을 알리지 않는다.
    config는 그래프 실행 설정(LangSmith trace 이름·메타데이터)이다.
    """
    context = GraphContext(services=services)
    filled_places = None

    match stage:
        case "places":
            result = run_place_stage(document, context, config)
        case "routes":
            result, filled_places = run_route_stage(document, days, context, config, on_progress)
        case "schedule":
            result = run_schedule_stage(document, days, context, config, on_progress)

    return StageRunResult(
        STAGE_OUTPUT_ADAPTERS[stage].dump_python(result, mode="json"),
        None if filled_places is None else STAGE_OUTPUT_ADAPTERS["places"].dump_python(filled_places, mode="json"),
    )
