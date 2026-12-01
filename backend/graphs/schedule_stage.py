"""C(시간표) 그래프.

[날짜별 교통 조회·시간표 병렬 실행] → 일차순 정렬
날짜별 시간표 서브그래프: 교통 조회 → 시간표 생성. 음식점 후보 조회나 동선 최적화는 다시 하지 않는다.
"""

from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from langgraph.types import Send

from backend.graphs.context import GraphContext
from backend.graphs.nodes.daily_schedule import (
    build_daily_schedule_node,
    collect_transit_times_node,
)
from backend.graphs.state import (
    DailyScheduleState,
    DailyScheduleWorkerInput,
    ScheduleStageInput,
    ScheduleStageOutput,
    ScheduleStageState,
)
from backend.models.schedule import DailyRouteResult

# 날짜별 시간표 서브그래프
daily_schedule_builder = StateGraph(DailyScheduleState, context_schema=GraphContext)
daily_schedule_builder.add_node("collect_transit_times", collect_transit_times_node)
daily_schedule_builder.add_node("build_daily_schedule", build_daily_schedule_node)
daily_schedule_builder.add_edge(START, "collect_transit_times")
daily_schedule_builder.add_edge("collect_transit_times", "build_daily_schedule")
daily_schedule_builder.add_edge("build_daily_schedule", END)
daily_schedule_subgraph = daily_schedule_builder.compile()


# 음식점 배정이 끝난 하루 계획을 시간표 작업으로 보낸다
def dispatch_daily_schedules(state: ScheduleStageState) -> list[Send]:
    return [Send("run_daily_schedule", {"assigned_plan": plan}) for plan in state["assigned_daily_plans"]]


# 배정된 계획을 시간표 서브그래프에 전달하고, 계획의 필드와 교통·시간표 결과로 최종 결과를 만든다
def run_daily_schedule(
    state: DailyScheduleWorkerInput,
    runtime: Runtime[GraphContext],
    config: RunnableConfig,
) -> dict:
    plan = state["assigned_plan"]
    # model_dump로 중첩 모델을 dict로 바꾸지 않고 객체를 그대로 전달한다.
    result = daily_schedule_subgraph.invoke(
        {
            "daily_input": plan.daily_input,
            "place_details": plan.place_details,
            "optimized_route": plan.optimized_route,
            "selected_meals": plan.selected_meals,
        },
        config=config,
        context=runtime.context,
    )
    # 서브그래프가 바꾸지 않는 필드는 입력 계획에서 가져온다.
    route = DailyRouteResult(
        day=plan.daily_input.day,
        travel_date=plan.daily_input.travel_date,
        place_details=plan.place_details,
        optimized_route=plan.optimized_route,
        selected_meals=plan.selected_meals,
        transit_legs=result["transit_legs"],
        daily_schedule=result["daily_schedule"],
    )
    return {"daily_route_results": [route]}


# 모든 일차 작업이 끝난 뒤 누적 결과를 일차순으로 정렬한다
def collect_daily_routes_node(state: ScheduleStageState) -> dict:
    return {
        "daily_routes": sorted(
            state["daily_route_results"],
            key=lambda route: route.day,
        ),
    }


builder = StateGraph(
    ScheduleStageState,
    input_schema=ScheduleStageInput,
    output_schema=ScheduleStageOutput,
    context_schema=GraphContext,
)

builder.add_node("run_daily_schedule", run_daily_schedule, input_schema=DailyScheduleWorkerInput)
builder.add_node("collect_daily_routes_node", collect_daily_routes_node)

builder.add_conditional_edges(START, dispatch_daily_schedules, ["run_daily_schedule"])
builder.add_edge("run_daily_schedule", "collect_daily_routes_node")
builder.add_edge("collect_daily_routes_node", END)

schedule_stage_graph = builder.compile()
