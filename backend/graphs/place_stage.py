"""A(장소 계획) 그래프.

입력 초기화 → 요청 장소 조회 → 도시 계획 → (관광지 계획 → 관광지 매핑) ∥ 숙소 검색 ∥ 공항 선정
세 분기가 모두 끝나면 종료하고, 결과는 ① 도시·관광지 확인 단계에서 사용자가 수정한다.
"""

from langgraph.graph import END, START, StateGraph

from backend.graphs.context import GraphContext
from backend.graphs.nodes.place_planning import (
    airport_planning_node,
    draft_planning_node,
    fetch_requested_places_node,
    find_google_place_id_node,
    hotel_planning_node,
    initialize_state,
    place_planning_node,
)
from backend.graphs.state import PlaceStageOutput, PlaceStageState
from backend.models.trip_input import TravelPlanningInput

builder = StateGraph(
    PlaceStageState,
    input_schema=TravelPlanningInput,
    output_schema=PlaceStageOutput,
    context_schema=GraphContext,
)

builder.add_node("initialize_state", initialize_state)
builder.add_node("fetch_requested_places_node", fetch_requested_places_node)
builder.add_node("draft_planning_node", draft_planning_node)
builder.add_node("place_planning_node", place_planning_node)
builder.add_node("hotel_planning_node", hotel_planning_node)
builder.add_node("airport_planning_node", airport_planning_node)
builder.add_node("find_google_place_id_node", find_google_place_id_node)

builder.add_edge(START, "initialize_state")
# 요청 장소를 먼저 조회해 도시 계획에 주소를 제공
builder.add_edge("initialize_state", "fetch_requested_places_node")
builder.add_edge("fetch_requested_places_node", "draft_planning_node")

# 도시 계획 이후 세 노드를 병렬 실행
for node_name in (
    "place_planning_node",
    "hotel_planning_node",
    "airport_planning_node",
):
    builder.add_edge("draft_planning_node", node_name)

# 관광지 계획 완료 후 바로 Place ID 매핑
builder.add_edge("place_planning_node", "find_google_place_id_node")

# 세 분기의 최종 결과가 모두 준비되면 종료
builder.add_edge(
    [
        "find_google_place_id_node",
        "hotel_planning_node",
        "airport_planning_node",
    ],
    END,
)

place_stage_graph = builder.compile()
