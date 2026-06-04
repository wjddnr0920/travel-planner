from typing import Any, Optional

from chatbot.agent.state import PlaceRecord, TripState
from chatbot.agent.nodes.helpers import dedupe_keep_order, fail_state_update
from chatbot.tools.places_text_search_tool import google_places_text_search


def _extract_first_place(tool_output: dict[str, Any]) -> Optional[dict[str, Any]]:
    """
    Places tool 출력에서 첫 번째 결과만 추출한다.

    요구사항에 따라 동일 쿼리에서 여러 place_id가 나오면 첫 번째를 사용한다.
    """

    places = tool_output.get("places") or []
    if not places:
        return None

    first = places[0]
    place_id = first.get("id")
    lat = first.get("latitude")
    lng = first.get("longitude")
    display_name = first.get("display_name")

    if not place_id or lat is None or lng is None or not display_name:
        return None

    normalized_display_name = str(display_name).strip()
    if not normalized_display_name:
        return None

    return {
        "place_id": str(place_id),
        "display_name": normalized_display_name,
        "lat": float(lat),
        "lng": float(lng),
    }


def _search_with_single_retry(
    query: str,
    destination: str,
) -> Optional[dict[str, Any]]:
    """
    장소 검색 1회 + 실패 시 1회 재시도.

    재시도 전략:
    - 원본 쿼리 실패 시 "{쿼리} {여행지}" 형태로 컨텍스트를 붙여 재검색
    """

    first_output = google_places_text_search.invoke(query)
    first_hit = _extract_first_place(first_output)
    if first_hit is not None:
        return first_hit

    retry_query = f"{query} {destination}".strip()
    retry_output = google_places_text_search.invoke(retry_query)
    return _extract_first_place(retry_output)


def normalize_places(state: TripState) -> TripState:
    """
    [노드 3] 장소 ID/좌표 정규화.

    입력:
    - draft_plan.all_place_queries
    - draft_plan.hotel_query

    출력:
    - place_registry(place_id -> PlaceRecord)
    - place_query_to_id(query -> place_id)

    실패 정책:
    - 장소별 1회 재시도 후에도 실패하면 노드 실패 처리
    """

    node_name = "normalize_places"
    trip_spec = state.get("trip_spec") or {}
    draft_plan = state.get("draft_plan") or {}

    all_place_queries = dedupe_keep_order(draft_plan.get("all_place_queries", []))
    hotel_query = str(draft_plan.get("hotel_query", "")).strip()
    arrival_airport_query = str(draft_plan.get("arrival_airport_query", "")).strip()
    departure_airport_query = str(draft_plan.get("departure_airport_query", "")).strip()

    if not all_place_queries or not hotel_query or not arrival_airport_query or not departure_airport_query:
        return fail_state_update(state, node_name, "draft_plan에 관광지/숙소 정보가 없어 정규화를 진행할 수 없습니다.")

    queries = dedupe_keep_order([*all_place_queries, hotel_query, arrival_airport_query, departure_airport_query])
    destination = str(trip_spec.get("destination", "")).strip()

    place_registry: dict[str, PlaceRecord] = {}
    place_query_to_id: dict[str, str] = {}
    unresolved_queries: list[str] = []

    for query in queries:
        try:
            hit = _search_with_single_retry(query=query, destination=destination)
        except Exception as exc:  # noqa: BLE001
            return fail_state_update(state, node_name, f"Places tool 호출 실패 ({query}): {exc}")

        if hit is None:
            unresolved_queries.append(query)
            continue

        place_id = hit["place_id"]
        place_query_to_id[query] = place_id

        # 동일 place_id가 여러 쿼리로 매칭될 수 있으므로,
        # registry에는 최초 기록만 유지한다.
        if place_id in place_registry:
            continue

        place_type = "hotel" if query == hotel_query else "attraction"
        place_registry[place_id] = {
            "query": query,
            "place_id": place_id,
            "display_name": hit["display_name"],
            "lat": hit["lat"],
            "lng": hit["lng"],
            "place_type": place_type,
        }

    if unresolved_queries:
        return fail_state_update(
            state,
            node_name,
            f"아래 장소를 정규화하지 못했습니다(재시도 1회 포함): {', '.join(unresolved_queries)}",
        )

    if hotel_query not in place_query_to_id:
        return fail_state_update(state, node_name, "숙소 place_id 정규화에 실패했습니다.")

    return {
        "place_registry": place_registry,
        "place_query_to_id": place_query_to_id,
        "status": "in_progress",
        "failed_node": None,
    }
