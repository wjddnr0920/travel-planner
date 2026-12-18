"""여행 문서로 A·B·C 중 한 단계를 실행하고, 시간표를 만든 뒤 일정이 바뀐 날을 찾는다.

실행 한 번에 한 단계만 실행한다. 단계 입력은 저장된 여행 문서의 JSON을 모델로 다시 읽어 만든다.
- A(장소 계획)는 결과를 일정 문서로 바꿔 돌려준다.
- B(동선)는 계획한 날의 순서·식당·머무는 시간을 바꾼 일정 문서를 돌려준다.
- C(시간표)는 만든 날의 시간표를 문서의 기존 시간표와 합쳐 돌려준다.
B·C는 AI 일정과 직접 일정을 똑같이 다루고, 새로 조회한 영업시간을 문서에 함께 남기게 돌려준다. 노드는 DB를 모른다.
실행 설정(config)은 그래프에 그대로 넘겨, LangSmith trace에 실행 이름과 메타데이터가 붙게 한다.
"""

from collections.abc import Callable
from dataclasses import replace
from typing import Any
from uuid import uuid4

from langchain_core.runnables import RunnableConfig
from langgraph.graph.state import CompiledStateGraph
from pydantic import TypeAdapter

from backend.graphs.context import GraphContext
from backend.graphs.nodes.schedule_inputs import schedule_source
from backend.graphs.place_stage import place_stage_graph
from backend.graphs.route_stage import route_stage_graph
from backend.graphs.schedule_stage import schedule_stage_graph
from backend.graphs.state import PlaceStageOutput, RouteStageInput, ScheduleStageInput
from backend.models.itinerary import Itinerary, ItineraryDay, StopStay, VisitStop
from backend.models.places import PlaceAiNotes
from backend.models.routes import FailedDay
from backend.models.schedule import DailyRouteResult, ScheduleSource
from backend.models.trip_document import RunStage, TripDocument
from backend.models.trip_input import TravelPlanningInput, TripSettings
from backend.rules import DEFAULT_STAY_MINUTES
from backend.services.container import Services

DAILY_ROUTES = TypeAdapter(list[DailyRouteResult])
FAILED_DAYS = TypeAdapter(list[FailedDay])

# B·C에서 끝난 일차 수와 이번 실행이 계산하는 일차 수를 받는다
ProgressCallback = Callable[[int, int], None]


def stream_stage(
    graph: CompiledStateGraph,
    graph_input: dict[str, Any],
    context: GraphContext,
    config: RunnableConfig,
    worker_node: str,
    on_day_finished: Callable[[int], None],
) -> dict[str, Any]:
    """그래프를 스트리밍으로 실행해 날짜별 작업이 끝날 때마다 알리고, 마지막 상태를 돌려준다."""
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

    return state


def to_itinerary(trip_input: TravelPlanningInput, output: PlaceStageOutput) -> Itinerary:
    """A 결과를 일정 문서로 바꾼다.

    매핑한 관광지는 일차별로 나누고(이동만 하는 날은 빈 목록), 그 밖의 결과는 A의 기록으로 옮긴다.
    한 일차 안의 관광지 순서는 A가 정한 순서 그대로이고, 머무는 시간은 동선을 만들기 전까지 기본값이다.
    """
    visits_by_day: dict[int, list[VisitStop]] = {trip_day.day: [] for trip_day in trip_input.trip_days()}
    for place in output["google_maps_places"]:
        visits_by_day[place.day].append(
            VisitStop(
                id=uuid4().hex,
                kind="attraction",
                added_by="ai",
                stay=StopStay(minutes=DEFAULT_STAY_MINUTES, source="default"),
                **place.model_dump(exclude={"day", "search_name"}),
            )
        )

    return Itinerary(
        days=[ItineraryDay(day=day, stops=visits) for day, visits in visits_by_day.items()],
        hotel=output["hotel_info"],
        arrival_airport=output["arrival_airport_info"],
        departure_airport=output["departure_airport_info"],
        ai_notes=PlaceAiNotes(**{key: output[key] for key in PlaceAiNotes.model_fields}),
    )


def run_place_stage(document: TripDocument, context: GraphContext, config: RunnableConfig) -> dict[str, Any]:
    """여행 입력으로 도시·관광지·숙소·공항을 정하고 일정 문서로 돌려준다. 일차를 나누지 않고 전체를 계획한다."""
    trip_input = TravelPlanningInput.model_validate(document.input)
    output = place_stage_graph.invoke(trip_input.model_dump(), config=config, context=context)
    return {"itinerary": to_itinerary(trip_input, output).model_dump(mode="json")}


def run_route_stage(
    document: TripDocument,
    days: list[int] | None,
    context: GraphContext,
    config: RunnableConfig,
    on_progress: ProgressCallback,
) -> dict[str, Any]:
    """지정한 일차(비우면 이동만 하는 날을 뺀 모든 일차)의 순서와 식당을 정하고, 그 날들만 바꾼 일정 문서를 돌려준다."""
    settings = TripSettings.model_validate(document.input)
    trip_days = settings.trip_days()
    run_days = days or [trip_day.day for trip_day in trip_days if not trip_day.move_only]

    on_progress(0, len(run_days))
    stage_input: RouteStageInput = {
        "itinerary": Itinerary.model_validate(document.itinerary),
        "trip_days": trip_days,
        "pace": settings.pace,
        "days": run_days,
        "opening_hours": document.opening_hours,
    }
    state = stream_stage(
        route_stage_graph,
        stage_input,
        context,
        config,
        "run_daily_plan",
        lambda done_days: on_progress(done_days, len(run_days)),
    )
    return {
        "itinerary": state["itinerary"].model_dump(mode="json"),
        "opening_hours": state["opening_hours"],
    }


def run_schedule_stage(
    document: TripDocument,
    days: list[int] | None,
    context: GraphContext,
    config: RunnableConfig,
    on_progress: ProgressCallback,
) -> dict[str, Any]:
    """일정의 순서대로 지정한 일차(비우면 모든 일차)의 시간표를 만들고 문서의 기존 시간표와 합친다."""
    trip_days = TripSettings.model_validate(document.input).trip_days()
    run_days = days or [trip_day.day for trip_day in trip_days]
    previous = document.schedule or {"daily_routes": [], "failed_schedule_days": []}

    on_progress(0, len(run_days))
    stage_input: ScheduleStageInput = {
        "itinerary": Itinerary.model_validate(document.itinerary),
        "trip_days": trip_days,
        "days": run_days,
        "opening_hours": document.opening_hours,
    }
    # 날짜별 작업이 교통 조회 하나(빌린 브라우저 하나)를 함께 쓰고, 단계가 끝나면 닫는다
    with context.services.transit.open_session() as transit:
        state = stream_stage(
            schedule_stage_graph,
            stage_input,
            replace(context, transit=transit),
            config,
            "run_daily_schedule",
            lambda done_days: on_progress(done_days, len(run_days)),
        )

    def replace_days(old: list[dict], new: list[dict]) -> list[dict]:
        # 이번에 만든 일차의 항목만 새 결과로 바꾸고 일차순으로 정렬한다
        return sorted([item for item in old if item["day"] not in run_days] + new, key=lambda item: item["day"])

    return {
        "schedule": {
            "daily_routes": replace_days(
                previous["daily_routes"], DAILY_ROUTES.dump_python(state["daily_routes"], mode="json"),
            ),
            "failed_schedule_days": replace_days(
                previous["failed_schedule_days"], FAILED_DAYS.dump_python(state["failed_schedule_days"], mode="json"),
            ),
        },
        "opening_hours": state["opening_hours"],
    }


def find_changed_schedule_days(document: TripDocument) -> list[int]:
    """시간표가 지금 일정과 다르거나 시간표를 만들지 못한 일차. 시간표가 있는 문서에만 쓴다.

    여행 날짜·시각이나 숙소·공항을 비웠으면 모든 일차다(다시 정해야 시간표를 만들 수 있다).
    """
    itinerary = Itinerary.model_validate(document.itinerary)
    trip_days = TripSettings.model_validate(document.input).trip_days()
    if trip_days is None or None in (itinerary.hotel, itinerary.arrival_airport, itinerary.departure_airport):
        return [day.day for day in itinerary.days]

    sources = {
        route["day"]: ScheduleSource.model_validate(route["source"]) for route in document.schedule["daily_routes"]
    }
    return [trip_day.day for trip_day in trip_days if sources.get(trip_day.day) != schedule_source(itinerary, trip_day)]


def run_stage(
    stage: RunStage,
    document: TripDocument,
    days: list[int] | None,
    services: Services,
    on_progress: ProgressCallback,
    config: RunnableConfig,
) -> dict[str, Any]:
    """문서로 단계 하나를 실행하고, 문서에서 바꿀 칸(itinerary·opening_hours·schedule)의 새 값(JSON)을 돌려준다.

    days는 B·C에서 계산할 일차이고 None이면 모든 일차다. A는 일차를 나누지 않아 진행을 알리지 않는다.
    config는 그래프 실행 설정(LangSmith trace 이름·메타데이터)이다.
    """
    context = GraphContext(services=services)

    match stage:
        case "places":
            return run_place_stage(document, context, config)
        case "routes":
            return run_route_stage(document, days, context, config, on_progress)
        case "schedule":
            return run_schedule_stage(document, days, context, config, on_progress)
