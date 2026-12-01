"""A → B → C 그래프 연속 실행.

사용자 확인 없이 세 단계를 이어서 실행한다(3단계의 end-to-end 실행). 단계 시작, 날짜별 작업 완료, 단계 결과를
진행 보고 객체에 알리고, 단계 결과는 여행 문서에 저장할 수 있게 JSON으로 바꿔 넘긴다. 노드는 DB를 모른다.
"""

from collections.abc import Callable
from typing import Any, Protocol

from langgraph.graph.state import CompiledStateGraph
from pydantic import TypeAdapter

from backend.graphs.context import GraphContext
from backend.graphs.place_stage import place_stage_graph
from backend.graphs.route_stage import route_stage_graph
from backend.graphs.schedule_stage import schedule_stage_graph
from backend.graphs.state import (
    PlaceStageOutput,
    RouteStageInput,
    RouteStageOutput,
    ScheduleStageInput,
    ScheduleStageOutput,
)
from backend.models.trip_document import RunStage
from backend.models.trip_input import TravelPlanningInput
from backend.services.container import Services

# 단계 결과를 JSON으로 바꾼다. 4단계에서는 같은 형식으로 다시 읽어 B·C를 재실행한다
STAGE_OUTPUT_ADAPTERS = {
    "places": TypeAdapter(PlaceStageOutput),
    "routes": TypeAdapter(RouteStageOutput),
    "schedule": TypeAdapter(ScheduleStageOutput),
}


class StageReporter(Protocol):
    """단계 진행을 받는 쪽. 실행기는 실행 기록과 여행 문서에 저장한다."""

    # B·C는 전체 일차 수를, A는 None을 넘긴다
    def stage_started(self, stage: RunStage, total_days: int | None) -> None: ...

    def day_finished(self, stage: RunStage, done_days: int, total_days: int) -> None: ...

    # 단계 결과(JSON)
    def stage_finished(self, stage: RunStage, result: dict[str, Any]) -> None: ...


def stream_stage(
    graph: CompiledStateGraph,
    graph_input: dict[str, Any],
    context: GraphContext,
    output_keys: list[str],
    worker_node: str,
    on_day_finished: Callable[[int], None],
) -> dict[str, Any]:
    """그래프를 스트리밍으로 실행해 날짜별 작업이 끝날 때마다 알리고, 마지막 상태에서 출력만 골라 돌려준다."""
    done_days = 0
    state: dict[str, Any] = {}

    for mode, chunk in graph.stream(
        graph_input,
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


def run_all_stages(
    trip_input: TravelPlanningInput,
    services: Services,
    reporter: StageReporter,
) -> dict[str, Any]:
    """세 그래프를 이어서 실행하고 출력을 하나로 합쳐 반환한다."""
    context = GraphContext(services=services)

    reporter.stage_started("places", None)
    place_result = place_stage_graph.invoke(trip_input.model_dump(), context=context)
    reporter.stage_finished(
        "places",
        STAGE_OUTPUT_ADAPTERS["places"].dump_python(place_result, mode="json"),
    )

    # B 입력: 여행 입력 일부 + A 결과
    available = {**trip_input.model_dump(), **place_result}
    route_days = len(trip_input.trip_days())
    reporter.stage_started("routes", route_days)
    route_result = stream_stage(
        route_stage_graph,
        {key: available[key] for key in RouteStageInput.__annotations__},
        context,
        list(RouteStageOutput.__annotations__),
        "run_daily_plan",
        lambda done_days: reporter.day_finished("routes", done_days, route_days),
    )
    reporter.stage_finished(
        "routes",
        STAGE_OUTPUT_ADAPTERS["routes"].dump_python(route_result, mode="json"),
    )

    # C는 B에서 성공한 날만 실행한다
    schedule_days = len(route_result["assigned_daily_plans"])
    reporter.stage_started("schedule", schedule_days)
    schedule_result = stream_stage(
        schedule_stage_graph,
        {key: route_result[key] for key in ScheduleStageInput.__annotations__},
        context,
        list(ScheduleStageOutput.__annotations__),
        "run_daily_schedule",
        lambda done_days: reporter.day_finished("schedule", done_days, schedule_days),
    )
    reporter.stage_finished(
        "schedule",
        STAGE_OUTPUT_ADAPTERS["schedule"].dump_python(schedule_result, mode="json"),
    )

    return {**place_result, **route_result, **schedule_result}
