"""B(동선 계획) 그래프.

빈 활동 채우기 → 일차별 입력 구성 → [날짜별 계획 병렬 실행] → 전체 계획 수집 → 여행 전체 음식점 배정
날짜별 계획 서브그래프: (관람 시간 ∥ 영업시간 ∥ 음식점 후보) → 관광지 정보 합치기 → 동선 최적화
이동만 하는 날과 관광지·식사가 모두 없는 날은 서브그래프를 실행하지 않는다.
날짜별 계획이 실패하면 그날만 실패한 날로 남기고, 음식점 배정은 성공한 날끼리 한다.
날짜를 지정하면 그 일차만 계획하고, 음식점도 그 일차의 식사만 배정한다(다시 계산하지 않는 날의 식당은 사용 횟수에 넣는다).
활동을 비워 둔 관광지는 계획하는 날의 것만 맨 앞에서 채우고, 채운 장소는 실행을 마친 뒤 장소 문서에도 저장한다.
결과는 ② 동선·음식점 확인 단계에서 사용자가 수정한다.
"""

import logging

from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from langgraph.types import Send

from backend.graphs.context import GraphContext
from backend.graphs.nodes.activity_filling import fill_blank_activities_node
from backend.graphs.nodes.daily_inputs import build_daily_route_inputs_node
from backend.graphs.nodes.daily_plan import (
    collect_opening_hours_node,
    collect_restaurant_candidates_node,
    collect_stay_times_node,
    get_required_meals,
    merge_place_details_node,
    optimize_daily_route_node,
)
from backend.graphs.nodes.restaurant_assignment import assign_trip_restaurants_node
from backend.graphs.state import (
    DailyPlanState,
    DailyRouteWorkerInput,
    RouteStageInput,
    RouteStageOutput,
    RouteStageState,
)
from backend.models.routes import DailyPlanResult, FailedDay, RouteOptimizationResult

logger = logging.getLogger(__name__)

# 그날 동선을 만들지 못했을 때 화면에 보여 줄 이유. 실제 원인(외부 조회·LLM 오류 원문)은 로그에 남긴다
ROUTE_DAY_FAILURE_REASON = "장소 정보나 AI 응답을 받는 중에 문제가 생겼어요."

# 날짜별 계획 서브그래프
daily_plan_builder = StateGraph(DailyPlanState, context_schema=GraphContext)
daily_plan_builder.add_node("collect_stay_times", collect_stay_times_node)
daily_plan_builder.add_node("collect_opening_hours", collect_opening_hours_node)
daily_plan_builder.add_node("collect_restaurant_candidates", collect_restaurant_candidates_node)
daily_plan_builder.add_node("merge_place_details", merge_place_details_node)
daily_plan_builder.add_node("optimize_daily_route", optimize_daily_route_node)

# 서로 독립적인 세 수집 노드를 병렬 실행하고, 모두 끝나면 합류
parallel_collect_nodes = [
    "collect_stay_times",
    "collect_opening_hours",
    "collect_restaurant_candidates",
]
for node_name in parallel_collect_nodes:
    daily_plan_builder.add_edge(START, node_name)
daily_plan_builder.add_edge(parallel_collect_nodes, "merge_place_details")
daily_plan_builder.add_edge("merge_place_details", "optimize_daily_route")
daily_plan_builder.add_edge("optimize_daily_route", END)
daily_plan_subgraph = daily_plan_builder.compile()


# 하루 입력을 날짜별 계획 작업으로 보낸다
def dispatch_daily_plans(state: RouteStageState) -> list[Send]:
    return [Send("run_daily_plan", {"daily_input": item}) for item in state["daily_route_inputs"]]


# 날짜별 계획 서브그래프를 호출해 중간 결과를 부모에 반환한다.
# 이동만 하는 날과 관광지·식사가 모두 없는 날은 조회·LLM 호출 없이 출발지→도착지만 남긴다.
def run_daily_plan(
    state: DailyRouteWorkerInput,
    runtime: Runtime[GraphContext],
    config: RunnableConfig,
) -> dict:
    daily_input = state["daily_input"]

    if daily_input.move_only or not (daily_input.stops or get_required_meals(daily_input)):
        plan = DailyPlanResult(
            daily_input=daily_input,
            place_details={},
            restaurant_candidates={},
            restaurant_details={},
            optimized_route=RouteOptimizationResult(
                ordered_place_ids=[],
                reason=(
                    "이동만 하는 날"
                    if daily_input.move_only
                    else "방문할 관광지와 식사가 없는 날"
                ),
            ),
        )
        return {"daily_plan_results": [plan]}

    # 외부 조회·LLM이 실패하면 그날만 실패로 남기고 다른 날짜는 계속 진행
    try:
        result = daily_plan_subgraph.invoke(
            {"daily_input": daily_input},
            config=config,
            context=runtime.context,
        )
    except Exception:
        logger.exception("[%d일차 동선 계획 실패]", daily_input.day)
        return {"daily_plan_failures": [FailedDay(day=daily_input.day, reason=ROUTE_DAY_FAILURE_REASON)]}

    plan = DailyPlanResult(
        daily_input=daily_input,
        place_details=result["place_details"],
        restaurant_candidates=result["restaurant_candidates"],
        restaurant_details=result["restaurant_details"],
        optimized_route=result["optimized_route"],
        fixed_restaurants=result["fixed_restaurants"],
    )
    return {"daily_plan_results": [plan]}


# 날짜별 계획 결과와 실패한 날을 일차순으로 정렬한다. 모든 날이 성공하거나 모두 실패하면 한쪽은 비어 있다
def collect_daily_plans_node(state: RouteStageState) -> dict:
    return {
        "daily_plans": sorted(
            state.get("daily_plan_results", []),
            key=lambda plan: plan.daily_input.day,
        ),
        "failed_route_days": sorted(
            state.get("daily_plan_failures", []),
            key=lambda failure: failure.day,
        ),
    }


builder = StateGraph(
    RouteStageState,
    input_schema=RouteStageInput,
    output_schema=RouteStageOutput,
    context_schema=GraphContext,
)

builder.add_node("fill_blank_activities", fill_blank_activities_node)
builder.add_node("build_daily_route_inputs_node", build_daily_route_inputs_node)
builder.add_node("run_daily_plan", run_daily_plan, input_schema=DailyRouteWorkerInput)
builder.add_node("collect_daily_plans", collect_daily_plans_node)
builder.add_node("assign_trip_restaurants", assign_trip_restaurants_node)

builder.add_edge(START, "fill_blank_activities")
builder.add_edge("fill_blank_activities", "build_daily_route_inputs_node")
builder.add_conditional_edges(
    "build_daily_route_inputs_node", dispatch_daily_plans, ["run_daily_plan"]
)
builder.add_edge("run_daily_plan", "collect_daily_plans")
builder.add_edge("collect_daily_plans", "assign_trip_restaurants")
builder.add_edge("assign_trip_restaurants", END)

route_stage_graph = builder.compile()
