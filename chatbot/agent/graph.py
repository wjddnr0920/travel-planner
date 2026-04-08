from typing import Literal

from langgraph.graph import END, START, StateGraph
from langgraph.types import Send

from chatbot.agent.state import TripState
from chatbot.agent.nodes import (
    collect_user_info,
    finalize_day_optimizations,
    generate_draft_plan,
    normalize_places,
    optimize_day_order,
    route_days,
)


def _route_by_status(state: TripState) -> Literal["ok", "fail"]:
    """
    공통 분기 라우터.

    각 노드가 status="failed"를 기록하면 END로 종료하고,
    그렇지 않으면 다음 노드로 진행한다.
    """

    if state.get("status") == "failed":
        return "fail"
    return "ok"


def _prepare_day_optimization_fan_out(state: TripState) -> TripState:
    """
    fan-out 직전 집계 필드를 초기화한다.

    이 노드는 상태 정리 역할만 수행하고,
    실제 분기 생성은 다음 conditional router에서 처리한다.
    """

    return {
        "optimized_day_routes": [],
        "matrix_minutes_by_day": {},
        "optimization_errors": [],
    }


def _build_day_optimization_sends(state: TripState):
    """
    day_routes를 기준으로 optimize_day_order worker 노드로 fan-out한다.

    - 각 Send는 day_route 1건만 포함한다.
    - fan-in 결과 검증을 위해 finalize_day_optimizations로 합류한다.
    """

    day_routes = state.get("day_routes") or []
    if not day_routes:
        return "finalize_day_optimizations"

    shared_trip_spec = state.get("trip_spec") or {}
    shared_place_registry = state.get("place_registry") or {}

    sends: list[Send] = []
    for day_route in day_routes:
        sends.append(
            Send(
                "optimize_day_order",
                {
                    "day_route": day_route,
                    "trip_spec": shared_trip_spec,
                    "place_registry": shared_place_registry,
                },
            )
        )
    return sends


def compile_draft_subgraph():
    """
    Draft Planning Subgraph 컴파일 함수.

    노드 순서:
    1) collect_user_info
    2) generate_draft_plan
    3) normalize_places
    4) route_days
    5) fan_out_day_optimizations -> optimize_day_order (병렬) -> finalize_day_optimizations
    """

    builder = StateGraph(TripState)

    builder.add_node("collect_user_info", collect_user_info)
    builder.add_node("generate_draft_plan", generate_draft_plan)
    builder.add_node("normalize_places", normalize_places)
    builder.add_node("route_days", route_days)
    builder.add_node("fan_out_day_optimizations", _prepare_day_optimization_fan_out)
    builder.add_node("optimize_day_order", optimize_day_order)
    builder.add_node("finalize_day_optimizations", finalize_day_optimizations)

    builder.add_edge(START, "collect_user_info")

    builder.add_conditional_edges(
        "collect_user_info",
        _route_by_status,
        {
            "ok": "generate_draft_plan",
            "fail": END,
        },
    )
    builder.add_conditional_edges(
        "generate_draft_plan",
        _route_by_status,
        {
            "ok": "normalize_places",
            "fail": END,
        },
    )
    builder.add_conditional_edges(
        "normalize_places",
        _route_by_status,
        {
            "ok": "route_days",
            "fail": END,
        },
    )
    builder.add_conditional_edges(
        "route_days",
        _route_by_status,
        {
            "ok": "fan_out_day_optimizations",
            "fail": END,
        },
    )
    builder.add_conditional_edges(
        "fan_out_day_optimizations",
        _build_day_optimization_sends,
        ["optimize_day_order", "finalize_day_optimizations"],
    )
    builder.add_edge("optimize_day_order", "finalize_day_optimizations")
    builder.add_conditional_edges(
        "finalize_day_optimizations",
        _route_by_status,
        {
            "ok": END,
            "fail": END,
        },
    )

    return builder.compile()


def compile_graph(mode: str = "draft_only"):
    """
    프로젝트 공용 진입점.

    현재 구현 범위는 Draft Planning Subgraph만 포함하므로
    mode는 draft_only만 허용한다.
    """

    if mode != "draft_only":
        raise ValueError("현재는 'draft_only' 모드만 지원합니다.")
    return compile_draft_subgraph()
