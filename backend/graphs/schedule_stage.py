"""C(시간표) 그래프.

영업시간 조회 → 하루 입력 구성 → [날짜별 교통 조회·시간표 병렬 실행] → 일차순 정렬
일정의 순서·머무는 시간·식당을 그대로 쓰고, AI를 부르지 않는다.
날짜별 시간표 서브그래프: 교통 조회 → 시간표 생성 → 사실 안내 붙이기.
날짜별 시간표가 실패하면 그날만 실패한 날로 남긴다.
"""

import logging

from langchain_core.runnables import RunnableConfig
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime
from langgraph.types import Send

from backend.graphs.context import GraphContext
from backend.graphs.nodes.daily_schedule import (
    attach_schedule_notices_node,
    build_daily_schedule_node,
    collect_transit_times_node,
)
from backend.graphs.nodes.schedule_inputs import (
    build_schedule_inputs_node,
    look_up_opening_hours_node,
    schedule_source,
)
from backend.graphs.state import (
    DailyScheduleState,
    DailyScheduleWorkerInput,
    ScheduleStageInput,
    ScheduleStageOutput,
    ScheduleStageState,
)
from backend.models.routes import FailedDay
from backend.models.schedule import DailyRouteResult

logger = logging.getLogger(__name__)

# 그날 시간표를 만들지 못했을 때 화면에 보여 줄 이유. 실제 원인(교통 조회 오류 원문 등)은 로그에 남긴다
SCHEDULE_DAY_FAILURE_REASON = "교통편을 조회하거나 시간표를 만드는 중에 문제가 생겼어요."

# 날짜별 시간표 서브그래프
daily_schedule_builder = StateGraph(DailyScheduleState, context_schema=GraphContext)
daily_schedule_builder.add_node("collect_transit_times", collect_transit_times_node)
daily_schedule_builder.add_node("build_daily_schedule", build_daily_schedule_node)
daily_schedule_builder.add_node("attach_schedule_notices", attach_schedule_notices_node)
daily_schedule_builder.add_edge(START, "collect_transit_times")
daily_schedule_builder.add_edge("collect_transit_times", "build_daily_schedule")
daily_schedule_builder.add_edge("build_daily_schedule", "attach_schedule_notices")
daily_schedule_builder.add_edge("attach_schedule_notices", END)
daily_schedule_subgraph = daily_schedule_builder.compile()


# 하루 입력과 그날 일정(시간표를 만든 뒤 달라졌는지 비교할 값)을 날짜별 작업으로 보낸다
def dispatch_daily_schedules(state: ScheduleStageState) -> list[Send]:
    trip_days = {trip_day.day: trip_day for trip_day in state["trip_days"]}
    return [
        Send(
            "run_daily_schedule",
            {"day_input": item, "source": schedule_source(state["itinerary"], trip_days[item.day])},
        )
        for item in state["day_inputs"]
    ]


# 하루 입력을 시간표 서브그래프에 전달하고, 교통·시간표 결과로 최종 결과를 만든다
def run_daily_schedule(
    state: DailyScheduleWorkerInput,
    runtime: Runtime[GraphContext],
    config: RunnableConfig,
) -> dict:
    day_input = state["day_input"]

    # 교통 조회 등이 실패하면 그날만 실패로 남기고 다른 날짜는 계속 진행
    try:
        result = daily_schedule_subgraph.invoke(
            {"day_input": day_input},
            config=config,
            context=runtime.context,
        )
    except Exception:
        logger.exception("[%d일차 시간표 실패]", day_input.day)
        return {"daily_schedule_failures": [FailedDay(day=day_input.day, reason=SCHEDULE_DAY_FAILURE_REASON)]}

    route = DailyRouteResult(
        day=day_input.day,
        travel_date=day_input.travel_date,
        source=state["source"],
        transit_legs=result["transit_legs"],
        daily_schedule=result["daily_schedule"],
    )
    return {"daily_route_results": [route]}


# 모든 일차 작업이 끝난 뒤 누적 결과와 실패한 날을 일차순으로 정렬한다
def collect_daily_routes_node(state: ScheduleStageState) -> dict:
    return {
        "daily_routes": sorted(
            state.get("daily_route_results", []),
            key=lambda route: route.day,
        ),
        "failed_schedule_days": sorted(
            state.get("daily_schedule_failures", []),
            key=lambda failure: failure.day,
        ),
    }


builder = StateGraph(
    ScheduleStageState,
    input_schema=ScheduleStageInput,
    output_schema=ScheduleStageOutput,
    context_schema=GraphContext,
)

builder.add_node("look_up_opening_hours", look_up_opening_hours_node)
builder.add_node("build_schedule_inputs", build_schedule_inputs_node)
builder.add_node("run_daily_schedule", run_daily_schedule, input_schema=DailyScheduleWorkerInput)
builder.add_node("collect_daily_routes", collect_daily_routes_node)

builder.add_edge(START, "look_up_opening_hours")
builder.add_edge("look_up_opening_hours", "build_schedule_inputs")
builder.add_conditional_edges("build_schedule_inputs", dispatch_daily_schedules, ["run_daily_schedule"])
builder.add_edge("run_daily_schedule", "collect_daily_routes")
builder.add_edge("collect_daily_routes", END)

schedule_stage_graph = builder.compile()
