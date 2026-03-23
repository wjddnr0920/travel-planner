from __future__ import annotations

from typing import Any, Callable, Literal

from langgraph.graph import END, StateGraph
from langgraph.types import Send

from .nodes.draft_travel_outline import build_draft_travel_outline_node
from .nodes.finalize_itinerary import build_finalize_itinerary_node
from .nodes.parse_user_request import build_parse_user_request_node
from .nodes.plan_single_day_route import build_plan_single_day_route_node
from .nodes.route_days import build_route_days_node
from .state import TravelPlanState


NodeCallable = Callable[[TravelPlanState], dict[str, Any]]


def _dispatch_day_jobs(state: TravelPlanState) -> str | list[Send]:
    """
    route_days 결과를 기반으로 병렬 일차 계획 작업을 분배한다.

    - day_jobs가 없으면 finalize_itinerary로 바로 이동한다.
    - day_jobs가 있으면 day 수만큼 Send를 생성해 병렬 처리한다.
    """
    jobs = state.get("day_jobs") or []
    if not jobs:
        return "finalize_itinerary"

    travel_request = dict(state.get("travel_request") or {})
    place_lookup = dict(state.get("place_lookup") or {})

    sends: list[Send] = []
    for job in jobs:
        sends.append(
            Send(
                "plan_single_day_route",
                {
                    # Send payload는 병렬 노드가 필요한 최소 맥락만 포함한다.
                    "travel_request": travel_request,
                    "place_lookup": place_lookup,
                    "day_job": dict(job),
                },
            )
        )
    return sends


def build_graph(
    *,
    mode: Literal["full", "parse_only"] = "full",
    parse_user_request_node: NodeCallable | None = None,
    draft_travel_outline_node: NodeCallable | None = None,
    route_days_node: NodeCallable | None = None,
    plan_single_day_route_node: NodeCallable | None = None,
    finalize_itinerary_node: NodeCallable | None = None,
) -> StateGraph:
    """
    그래프 구성 모드:
    - parse_only: START -> parse_user_request -> END
      (기존 파싱 전용 데모 UI와의 호환을 위해 유지)
    - full:
      parse_user_request -> draft_travel_outline -> route_days
      -> plan_single_day_route(병렬) -> finalize_itinerary -> END
    """
    graph = StateGraph(TravelPlanState)
    graph.add_node("parse_user_request", parse_user_request_node or build_parse_user_request_node())

    if mode == "parse_only":
        graph.set_entry_point("parse_user_request")
        graph.add_edge("parse_user_request", END)
        return graph

    graph.add_node("draft_travel_outline", draft_travel_outline_node or build_draft_travel_outline_node())
    graph.add_node("route_days", route_days_node or build_route_days_node())
    graph.add_node("plan_single_day_route", plan_single_day_route_node or build_plan_single_day_route_node())
    graph.add_node("finalize_itinerary", finalize_itinerary_node or build_finalize_itinerary_node())

    graph.set_entry_point("parse_user_request")
    graph.add_edge("parse_user_request", "draft_travel_outline")
    graph.add_edge("draft_travel_outline", "route_days")
    graph.add_conditional_edges("route_days", _dispatch_day_jobs)
    graph.add_edge("plan_single_day_route", "finalize_itinerary")
    graph.add_edge("finalize_itinerary", END)
    return graph


def compile_graph(
    *,
    mode: Literal["full", "parse_only"] = "full",
    parse_user_request_node: NodeCallable | None = None,
    draft_travel_outline_node: NodeCallable | None = None,
    route_days_node: NodeCallable | None = None,
    plan_single_day_route_node: NodeCallable | None = None,
    finalize_itinerary_node: NodeCallable | None = None,
) -> Any:
    return build_graph(
        mode=mode,
        parse_user_request_node=parse_user_request_node,
        draft_travel_outline_node=draft_travel_outline_node,
        route_days_node=route_days_node,
        plan_single_day_route_node=plan_single_day_route_node,
        finalize_itinerary_node=finalize_itinerary_node,
    ).compile()
