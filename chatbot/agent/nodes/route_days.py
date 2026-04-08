from chatbot.agent.state import DayRoute, TripState
from chatbot.agent.nodes.helpers import dedupe_keep_order, fail_state_update


def route_days(state: TripState) -> TripState:
    """
    [노드 4] 일자 배치(라우터 역할).

    이 노드는 복잡한 계산 없이,
    '일자 내부 순서 최적화' 노드가 쓰기 좋은 데이터 형태로 재구성한다.

    입력:
    - draft_plan.day_groups
    - draft_plan.hotel_query
    - place_query_to_id

    출력:
    - day_routes
      [{day_index, hotel_place_id, arrival_airport_place_id, departure_airport_place_id, stop_place_ids}, ...]
    """

    node_name = "route_days"

    draft_plan = state.get("draft_plan") or {}
    query_to_id = state.get("place_query_to_id") or {}

    day_groups = draft_plan.get("day_groups") or []
    hotel_query = str(draft_plan.get("hotel_query", "")).strip()
    arrival_airport_query = str(draft_plan.get("arrival_airport_query", "")).strip()
    departure_airport_query = str(draft_plan.get("departure_airport_query", "")).strip()

    if not day_groups or not hotel_query or not arrival_airport_query or not departure_airport_query:
        return fail_state_update(state, node_name, "day_groups 또는 hotel_query가 없어 라우팅을 진행할 수 없습니다.")

    hotel_place_id = query_to_id.get(hotel_query)
    arrival_airport_place_id = query_to_id.get(arrival_airport_query)
    departure_airport_place_id = query_to_id.get(departure_airport_query)

    if not hotel_place_id:
        return fail_state_update(state, node_name, "숙소 place_id를 찾을 수 없습니다.")
    if not arrival_airport_place_id:
        return fail_state_update(state, node_name, "도착 공항 place_id를 찾을 수 없습니다.")
    if not departure_airport_place_id:
        return fail_state_update(state, node_name, "출발 공항 place_id를 찾을 수 없습니다.")

    day_routes: list[DayRoute] = []

    for day_group in sorted(day_groups, key=lambda group: int(group.get("day_index") or 0)):
        day_index = int(day_group.get("day_index") or 0)
        if day_index <= 0:
            return fail_state_update(state, node_name, "day_index가 1 이상이 아닙니다.")

        stop_place_ids: list[str] = []
        for place_query in day_group.get("place_queries") or []:
            place_id = query_to_id.get(place_query)
            if not place_id:
                return fail_state_update(
                    state,
                    node_name,
                    f"일자 배치 중 place_id를 찾지 못한 관광지: {place_query}",
                )
            # day stop 목록에는 호텔과 공항을 넣지 않는다.
            if place_id == hotel_place_id or place_id == arrival_airport_place_id or place_id == departure_airport_place_id:
                continue
            stop_place_ids.append(place_id)

        day_routes.append(
            {
                "day_index": day_index,
                "hotel_place_id": hotel_place_id,
                "arrival_airport_place_id": arrival_airport_place_id,
                "departure_airport_place_id": departure_airport_place_id,
                "stop_place_ids": dedupe_keep_order(stop_place_ids),
            }
        )

    return {
        "day_routes": day_routes,
        "status": "in_progress",
        "failed_node": None,
    }
