"""A → B → C 그래프 연속 실행.

사용자 확인 없이 세 단계를 이어서 실행한다. 3단계의 end-to-end 실행과 테스트에서 사용한다.
"""

from langchain_core.runnables import RunnableConfig

from backend.graphs.context import GraphContext
from backend.graphs.place_stage import place_stage_graph
from backend.graphs.route_stage import route_stage_graph
from backend.graphs.schedule_stage import schedule_stage_graph
from backend.graphs.state import RouteStageInput, ScheduleStageInput
from backend.models.trip_input import TravelPlanningInput
from backend.services.container import Services


def run_all_stages(
    trip_input: TravelPlanningInput,
    services: Services,
    config: RunnableConfig | None = None,
) -> dict:
    """세 그래프의 출력을 하나로 합쳐 반환한다."""
    context = GraphContext(services=services)

    place_result = place_stage_graph.invoke(
        trip_input.model_dump(),
        config=config,
        context=context,
    )

    # B 입력: 여행 입력 일부 + A 결과
    available = {**trip_input.model_dump(), **place_result}
    route_result = route_stage_graph.invoke(
        {key: available[key] for key in RouteStageInput.__annotations__},
        config=config,
        context=context,
    )

    schedule_result = schedule_stage_graph.invoke(
        {key: route_result[key] for key in ScheduleStageInput.__annotations__},
        config=config,
        context=context,
    )

    return {**place_result, **route_result, **schedule_result}
