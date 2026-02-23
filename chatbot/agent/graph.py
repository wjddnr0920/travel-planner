from __future__ import annotations

from typing import Any, Callable

from langgraph.graph import END, StateGraph

from .nodes.parse_user_request import build_parse_user_request_node
from .state import TravelPlanState


NodeCallable = Callable[[TravelPlanState], dict[str, Any]]


def build_graph(parse_user_request_node: NodeCallable | None = None) -> StateGraph:
    """
    Build a minimal graph for the current phase:
      START -> parse_user_request -> END
    """
    graph = StateGraph(TravelPlanState)
    graph.add_node("parse_user_request", parse_user_request_node or build_parse_user_request_node())
    graph.set_entry_point("parse_user_request")
    graph.add_edge("parse_user_request", END)
    return graph


def compile_graph(parse_user_request_node: NodeCallable | None = None) -> Any:
    return build_graph(parse_user_request_node=parse_user_request_node).compile()
