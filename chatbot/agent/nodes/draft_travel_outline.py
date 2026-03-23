from __future__ import annotations

import json
from datetime import date, timedelta
from typing import Any, Callable

from langchain_core.messages import HumanMessage, SystemMessage

from chatbot.tools import google_places_text_search, google_routes_compute_route_matrix

from ..state import TravelPlanState
from .llm_utils import build_default_llm, parse_json_text


DRAFT_TRAVEL_OUTLINE_SYSTEM_PROMPT = """
너는 “여행 일정 초안 생성기”다.
입력으로 주어진 날짜 캘린더(day_type), 숙소, 관광지 후보만 사용해서
블록 기반(B1~B4) 일정 초안을 만든다.

[블록 정의]
- B1 오전, B2 오후1, B3 오후2, B4 밤
- 하루 권장 4블록(B1~B4).
- 단, 모든 일반일이 충분히 채워진 뒤에도 남는 활동이 있다면 일부 날짜는 4블록을 초과하는 “추가 블록(extra)”을 둘 수 있다.
  (기본은 권장 4블록 안에서 해결을 우선)

[가용 블록]
- normal day: available_blocks = 4
- travel day(입출국/도시이동): available_blocks = 2
- travel day는 도착/출발 시간이 불명확할 수 있으므로 활동이 0이어도 허용한다.
  (arrival_window/departure_window가 제공되면 그에 맞춰 travel day의 블록 배치를 더 적극적으로 할 수 있다)

[활동 블록(block_cost)]
- 다음 규칙으로 추정한다:
  - 일반 관광지(landmark 등): 1블록
  - 특수 관광지(theme_park, special_district, special_region(예: 교토), far_poi): 2블록
- 식사/카페/체크인/이동 같은 logistics/meal/free_time는 block_cost=0으로 취급한다.
  (관광지 부족을 숨기기 위해 0블록 항목을 1블록처럼 취급하지 말 것)

[배치 규칙]
1) 같은 관광지는 중복 배치하지 않는다.
2) block_cost=2인 항목은 연속 블록 2개를 차지해야 한다. (예: B2+B3 또는 B1+B2)
3) 우선순위(priority)가 높은 항목을 먼저 배치한다. (must > high > normal > optional)
4) google_routes_compute_route_matrix 결과(distance_m)를 사용해 가까운 항목끼리 같은 날에 우선 배치해 동선을 단순화한다(정밀 최적화는 하지 않음).
5) normal day는 가능한 한 B1~B4를 채우되, 관광지가 부족하면 빈 블록은 free_time(block_cost=0)으로 둔다.
6) travel day는 비워도 되며, 넣더라도 가벼운 1블록 정도를 권장한다(단, 확정 스케줄로 넣기 어렵다면 optional_suggestions로 분리).

[출력 요구]
- 반드시 JSON만 출력한다(설명 문장 금지).
- 입력에 없는 새로운 관광지/POI 이름을 만들어내지 않는다.
- 각 날짜별로 day_type, available_blocks, items(각 item에 block_cost 및 block_slots 포함), 그리고 일자별 activity_blocks 합계를 제공한다.
- 사용하지 못한 관광지는 unassigned_attractions에 포함한다.
- “추가로 더 넣을 수 있는 후보”는 optional_suggestions로 제공하되, 확정 일정(items)에는 무리하게 끼워 넣지 않는다.
""".strip()


def build_draft_travel_outline_node() -> Callable[[TravelPlanState], dict[str, Any]]:
    def draft_travel_outline(state: TravelPlanState) -> dict[str, Any]:
        errors: list[str] = []
        tool_logs: list[dict[str, Any]] = []

        travel_request = state.get("travel_request") or {}
        day_calendar = _ensure_day_calendar(state)
        attraction_candidates = _ensure_attraction_candidates(state)
        accommodation_candidates = state.get("accommodation_candidates") or travel_request.get("accommodations", [])

        # 장소 검색 결과는 이후 노드(일차별 상세 동선)에서도 재사용되므로 상태에 저장한다.
        place_lookup = dict(state.get("place_lookup") or {})
        place_candidates: list[dict[str, Any]] = []
        _collect_place_metadata(
            place_lookup=place_lookup,
            place_candidates=place_candidates,
            attractions=attraction_candidates,
            accommodations=accommodation_candidates,
            tool_logs=tool_logs,
            errors=errors,
        )

        route_matrix = _collect_route_matrix(place_lookup=place_lookup, tool_logs=tool_logs, errors=errors)

        accommodations_for_outline = [
            {
                "name": name,
                "place_id": (place_lookup.get(name) or {}).get("id"),
            }
            for name in accommodation_candidates
        ]
        attractions_for_outline = [
            {
                "name": item.get("name"),
                "category": item.get("category", "landmark"),
                "priority": item.get("priority", "normal"),
                "block_cost": int(item.get("block_cost", 1)),
                "place_id": (place_lookup.get(item.get("name", "")) or {}).get("id"),
            }
            for item in attraction_candidates
        ]

        outline_input = {
            "day_calendar": day_calendar,
            "accommodations": accommodations_for_outline,
            "attractions": attractions_for_outline,
            # 전체 NxN matrix는 매우 길어질 수 있으므로,
            # 프롬프트에는 필요한 요약만 넣어 토큰 비용을 줄인다.
            "route_matrix_summary": _summarize_route_matrix(
                matrix=route_matrix,
                accommodations=accommodations_for_outline,
                attractions=attractions_for_outline,
                max_edges=30,
            ),
        }

        outline_draft, llm_error = _invoke_outline_llm(outline_input)
        if llm_error:
            errors.append(llm_error)
            outline_draft = _build_fallback_outline(day_calendar=day_calendar, attractions=attraction_candidates)

        # LLM 출력이 부분적으로 비어 있어도 후속 노드가 동작할 수 있도록 보정한다.
        outline_draft = _normalize_outline_draft(outline_draft=outline_draft, day_calendar=day_calendar)

        block_usage_rate = _calculate_block_usage_rate(outline_draft)
        needs_place_fill = block_usage_rate < 0.5

        result: dict[str, Any] = {
            "place_lookup": place_lookup,
            "place_candidates": place_candidates,
            "route_matrix": route_matrix,
            "outline_draft": outline_draft,
            "block_usage_rate": block_usage_rate,
            "needs_place_fill": needs_place_fill,
        }

        if errors:
            result["errors"] = errors
        if tool_logs:
            result["tool_logs"] = tool_logs
        return result

    return draft_travel_outline


def _ensure_day_calendar(state: TravelPlanState) -> list[dict[str, Any]]:
    day_calendar = state.get("day_calendar") or []
    if day_calendar:
        return [dict(item) for item in day_calendar]

    # parse 노드가 생략된 비정상 경로에서도 최소 동작을 보장하기 위한 방어 로직.
    travel_request = state.get("travel_request") or {}
    total_days = int(travel_request.get("days", 0) or 0)
    start_date_text = str(travel_request.get("start_date", ""))
    if not total_days or not start_date_text:
        return []
    try:
        start_date = date.fromisoformat(start_date_text)
    except ValueError:
        return []

    calendar: list[dict[str, Any]] = []
    for idx in range(total_days):
        is_edge = idx == 0 or idx == total_days - 1
        day_type = "travel" if is_edge else "normal"
        current_date = start_date + timedelta(days=idx)
        calendar.append(
            {
                "day_index": idx + 1,
                "date": current_date.isoformat(),
                "day_type": day_type,
                "available_blocks": 2 if day_type == "travel" else 4,
                "arrival_window": None,
                "departure_window": None,
            }
        )
    return calendar


def _ensure_attraction_candidates(state: TravelPlanState) -> list[dict[str, Any]]:
    candidates = state.get("attraction_candidates") or []
    if candidates:
        return [dict(item) for item in candidates]

    # attraction_candidates가 비어 있으면 places 문자열 리스트를 최소 후보 구조로 승격한다.
    travel_request = state.get("travel_request") or {}
    places = travel_request.get("places") or []
    return [
        {
            "name": place_name,
            "category": "landmark",
            "priority": "normal",
            "block_cost": 1,
        }
        for place_name in places
    ]


def _collect_place_metadata(
    *,
    place_lookup: dict[str, dict[str, Any]],
    place_candidates: list[dict[str, Any]],
    attractions: list[dict[str, Any]],
    accommodations: list[str],
    tool_logs: list[dict[str, Any]],
    errors: list[str],
) -> None:
    """
    관광지/숙소 이름을 Places Text Search로 보강한다.

    결과는 두 형태로 저장한다.
    - place_lookup: 이름 -> 대표 좌표/ID(후속 노드 재사용)
    - place_candidates: 디버깅/검증용 후보 리스트
    """
    names: list[str] = []
    for item in attractions:
        name = str(item.get("name", "")).strip()
        if name:
            names.append(name)
    for name in accommodations:
        if str(name).strip():
            names.append(str(name).strip())

    unique_names = list(dict.fromkeys(names))

    for name in unique_names:
        if name in place_lookup and place_lookup[name].get("id"):
            continue

        payload = {"text_query": name}
        try:
            response = google_places_text_search.invoke(payload)
            places = response.get("places", []) or []
            place_candidates.extend(
                [
                    {
                        "query": name,
                        "id": item.get("id"),
                        "display_name": item.get("display_name"),
                        "latitude": item.get("latitude"),
                        "longitude": item.get("longitude"),
                        "formatted_address": item.get("formatted_address"),
                    }
                    for item in places[:3]
                ]
            )

            if places:
                top = places[0]
                place_lookup[name] = {
                    "id": top.get("id"),
                    "latitude": top.get("latitude"),
                    "longitude": top.get("longitude"),
                    "display_name": top.get("display_name"),
                    "formatted_address": top.get("formatted_address"),
                }

            tool_logs.append(
                {
                    "node": "draft_travel_outline",
                    "tool": "google_places_text_search",
                    "query": name,
                    "input": payload,
                    "output_summary": {
                        "result_count": len(places),
                        "top_place_id": (places[0] if places else {}).get("id"),
                    },
                }
            )
        except Exception as exc:
            errors.append(f"google_places_text_search failed for '{name}': {exc}")
            tool_logs.append(
                {
                    "node": "draft_travel_outline",
                    "tool": "google_places_text_search",
                    "query": name,
                    "input": payload,
                    "error": str(exc),
                }
            )


def _collect_route_matrix(
    *,
    place_lookup: dict[str, dict[str, Any]],
    tool_logs: list[dict[str, Any]],
    errors: list[str],
) -> dict[str, dict[str, dict[str, Any]]]:
    place_ids = [item.get("id") for item in place_lookup.values() if item.get("id")]
    place_ids = list(dict.fromkeys([str(pid) for pid in place_ids]))

    if len(place_ids) < 2:
        return {}

    payload = {
        "origins": [{"placeId": place_id} for place_id in place_ids],
        "destinations": [{"placeId": place_id} for place_id in place_ids],
        # 현재 정책은 only 대중교통이지만,
        # outline 단계에서는 "서로 멀다/가깝다" 판단이 목적이라 DRIVE 기준 행렬을 사용한다.
        "travel_mode": "DRIVE",
    }
    try:
        response = google_routes_compute_route_matrix.invoke(payload)
        matrix = response.get("matrix", {}) or {}
        tool_logs.append(
            {
                "node": "draft_travel_outline",
                "tool": "google_routes_compute_route_matrix",
                "input": {"origin_count": len(payload["origins"]), "destination_count": len(payload["destinations"])},
                "output_summary": {"matrix_origin_count": len(matrix)},
            }
        )
        return matrix
    except Exception as exc:
        errors.append(f"google_routes_compute_route_matrix failed: {exc}")
        tool_logs.append(
            {
                "node": "draft_travel_outline",
                "tool": "google_routes_compute_route_matrix",
                "input": {"origin_count": len(payload["origins"]), "destination_count": len(payload["destinations"])},
                "error": str(exc),
            }
        )
        return {}


def _invoke_outline_llm(outline_input: dict[str, Any]) -> tuple[dict[str, Any], str | None]:
    llm = build_default_llm(model_name="gpt-5.4")

    output_schema_hint = {
        "days": [
            {
                "day_index": 1,
                "date": "YYYY-MM-DD",
                "day_type": "normal | travel",
                "available_blocks": 4,
                "items": [
                    {
                        "name": "입력에 있던 관광지명",
                        "category": "landmark | theme_park | special_district | special_region | far_poi",
                        "priority": "must | high | normal | optional",
                        "block_cost": 1,
                        "block_slots": ["B1"],
                    }
                ],
                "activity_blocks": 1,
            }
        ],
        "unassigned_attractions": ["배치 못한 입력 관광지명"],
        "optional_suggestions": ["추가로 더 넣을 수 있는 후보(입력에 있던 이름만)"],
    }

    messages = [
        SystemMessage(content=DRAFT_TRAVEL_OUTLINE_SYSTEM_PROMPT),
        HumanMessage(
            content=(
                "입력 데이터(JSON):\n"
                f"{json.dumps(outline_input, ensure_ascii=False, indent=2)}\n\n"
                "출력 JSON 스키마 예시:\n"
                f"{json.dumps(output_schema_hint, ensure_ascii=False, indent=2)}\n\n"
                "위 스키마 형태의 JSON 객체만 출력해."
            )
        ),
    ]

    try:
        response = llm.invoke(messages)
    except Exception as exc:
        return {}, f"draft_travel_outline llm invoke failed: {exc}"

    text = getattr(response, "content", "") or ""
    parsed, parse_error = parse_json_text(text if isinstance(text, str) else str(text))
    if parse_error:
        return {}, f"draft_travel_outline llm json parse failed: {parse_error}"
    return parsed, None


def _normalize_outline_draft(*, outline_draft: dict[str, Any], day_calendar: list[dict[str, Any]]) -> dict[str, Any]:
    """
    LLM 출력의 누락 필드를 보정한다.

    보정 목표:
    - 모든 day에 day_type/available_blocks/activity_blocks 기본값을 채움
    - items가 없으면 빈 리스트로 보정
    - days 키 자체가 없으면 fallback 구조를 사용
    """
    if "days" not in outline_draft or not isinstance(outline_draft.get("days"), list):
        return _build_fallback_outline(day_calendar=day_calendar, attractions=[])

    normalized_days: list[dict[str, Any]] = []
    calendar_by_index = {int(day.get("day_index", 0)): day for day in day_calendar}

    for raw_day in outline_draft.get("days", []):
        if not isinstance(raw_day, dict):
            continue
        day_index = int(raw_day.get("day_index", 0) or 0)
        base = calendar_by_index.get(day_index, {})
        items = raw_day.get("items") if isinstance(raw_day.get("items"), list) else []

        # activity_blocks가 없으면 items의 block_cost 합계로 다시 계산한다.
        activity_blocks = raw_day.get("activity_blocks")
        if not isinstance(activity_blocks, int):
            activity_blocks = 0
            for item in items:
                if isinstance(item, dict):
                    try:
                        activity_blocks += int(item.get("block_cost", 0) or 0)
                    except (TypeError, ValueError):
                        continue

        normalized_days.append(
            {
                "day_index": day_index if day_index > 0 else int(base.get("day_index", 0) or 0),
                "date": raw_day.get("date") or base.get("date"),
                "day_type": raw_day.get("day_type") or base.get("day_type") or "normal",
                "available_blocks": int(raw_day.get("available_blocks") or base.get("available_blocks") or 4),
                "items": items,
                "activity_blocks": activity_blocks,
            }
        )

    return {
        "days": normalized_days,
        "unassigned_attractions": outline_draft.get("unassigned_attractions", []),
        "optional_suggestions": outline_draft.get("optional_suggestions", []),
    }


def _build_fallback_outline(*, day_calendar: list[dict[str, Any]], attractions: list[dict[str, Any]]) -> dict[str, Any]:
    """
    LLM 실패 시 사용할 결정론적 초안 생성 로직.

    목적:
    - 그래프가 멈추지 않고 route_days 단계로 진행되도록 최소 스키마를 보장한다.
    - 2블록 관광지는 연속 블록으로 배치한다.
    """
    days = [
        {
            "day_index": int(day.get("day_index", 0) or 0),
            "date": day.get("date"),
            "day_type": day.get("day_type", "normal"),
            "available_blocks": int(day.get("available_blocks", 4) or 4),
            "items": [],
            "activity_blocks": 0,
        }
        for day in day_calendar
    ]
    days.sort(key=lambda item: int(item.get("day_index", 0) or 0))

    # 우선순위 기반 정렬: must > high > normal > optional
    priority_rank = {"must": 0, "high": 1, "normal": 2, "optional": 3}
    sorted_attractions = sorted(
        attractions,
        key=lambda item: (
            priority_rank.get(str(item.get("priority", "normal")), 2),
            -int(item.get("block_cost", 1) or 1),
            str(item.get("name", "")),
        ),
    )

    # day별 점유 블록 추적용.
    occupied_slots: dict[int, set[int]] = {int(day["day_index"]): set() for day in days}
    unassigned: list[str] = []

    for attraction in sorted_attractions:
        name = str(attraction.get("name", "")).strip()
        if not name:
            continue
        cost = int(attraction.get("block_cost", 1) or 1)
        assigned = False

        for day in days:
            # fallback에서는 normal day 우선 배치한다.
            if day.get("day_type") != "normal":
                continue
            day_index = int(day.get("day_index", 0) or 0)
            max_blocks = int(day.get("available_blocks", 4) or 4)
            slots = _find_assignable_slots(occupied_slots[day_index], cost, max_blocks)
            if not slots:
                continue

            for slot in slots:
                occupied_slots[day_index].add(slot)

            day["items"].append(
                {
                    "name": name,
                    "category": attraction.get("category", "landmark"),
                    "priority": attraction.get("priority", "normal"),
                    "block_cost": cost,
                    "block_slots": [_block_name(slot) for slot in slots],
                }
            )
            day["activity_blocks"] = int(day.get("activity_blocks", 0) or 0) + cost
            assigned = True
            break

        if not assigned:
            unassigned.append(name)

    return {
        "days": days,
        "unassigned_attractions": unassigned,
        "optional_suggestions": unassigned[:5],
    }


def _find_assignable_slots(used: set[int], cost: int, max_blocks: int) -> list[int] | None:
    if cost <= 1:
        for slot in range(1, max_blocks + 1):
            if slot not in used:
                return [slot]
        return None

    # 2블록 이상은 연속 블록을 찾아 배치한다.
    for start_slot in range(1, max_blocks):
        end_slot = start_slot + cost - 1
        if end_slot > max_blocks:
            break
        candidate = list(range(start_slot, end_slot + 1))
        if all(slot not in used for slot in candidate):
            return candidate
    return None


def _block_name(slot_number: int) -> str:
    if slot_number == 1:
        return "B1"
    if slot_number == 2:
        return "B2"
    if slot_number == 3:
        return "B3"
    if slot_number == 4:
        return "B4"
    return f"extra_{slot_number - 4}"


def _summarize_route_matrix(
    *,
    matrix: dict[str, dict[str, dict[str, Any]]],
    accommodations: list[dict[str, Any]],
    attractions: list[dict[str, Any]],
    max_edges: int = 30,
) -> dict[str, list[dict[str, Any]]]:
    """
    LLM이 읽기 쉬운 그룹형 요약을 만든다.

    구성:
    1) 숙소-관광지 거리
    2) 가까운 관광지 쌍
    3) 먼 관광지 쌍
    """
    if max_edges <= 0:
        return {
            "accommodation_to_attraction": [],
            "nearby_attraction_pairs": [],
            "far_attraction_pairs": [],
        }

    def _as_int(value: Any) -> int | None:
        try:
            if value is None:
                return None
            return int(value)
        except (TypeError, ValueError):
            return None

    def _metric_key(cell: dict[str, Any]) -> tuple[float, float]:
        distance = _as_int(cell.get("distance_m"))
        duration = _as_int(cell.get("duration_s"))
        distance_key = float(distance) if distance is not None else float("inf")
        duration_key = float(duration) if duration is not None else float("inf")
        return (distance_key, duration_key)

    def _pick_better_cell(first: dict[str, Any] | None, second: dict[str, Any] | None) -> dict[str, Any] | None:
        if not first:
            return second
        if not second:
            return first
        return first if _metric_key(first) <= _metric_key(second) else second

    id_to_name: dict[str, str] = {}
    accommodation_ids: list[str] = []
    attraction_ids: list[str] = []

    for item in accommodations:
        place_id = str(item.get("place_id", "") or "").strip()
        name = str(item.get("name", "") or "").strip()
        if not place_id:
            continue
        accommodation_ids.append(place_id)
        if name:
            id_to_name[place_id] = name

    for item in attractions:
        place_id = str(item.get("place_id", "") or "").strip()
        name = str(item.get("name", "") or "").strip()
        if not place_id:
            continue
        attraction_ids.append(place_id)
        if name:
            id_to_name[place_id] = name

    accommodation_ids = list(dict.fromkeys(accommodation_ids))
    attraction_ids = list(dict.fromkeys(attraction_ids))

    accommodation_edges: list[dict[str, Any]] = []
    for accommodation_id in accommodation_ids:
        for attraction_id in attraction_ids:
            if accommodation_id == attraction_id:
                continue
            forward = (matrix.get(accommodation_id) or {}).get(attraction_id)
            reverse = (matrix.get(attraction_id) or {}).get(accommodation_id)
            cell = _pick_better_cell(forward, reverse)
            if not cell:
                continue
            accommodation_edges.append(
                {
                    "accommodation_name": id_to_name.get(accommodation_id, accommodation_id),
                    "accommodation_place_id": accommodation_id,
                    "attraction_name": id_to_name.get(attraction_id, attraction_id),
                    "attraction_place_id": attraction_id,
                    "distance_m": _as_int(cell.get("distance_m")),
                    "duration_s": _as_int(cell.get("duration_s")),
                    "condition": cell.get("condition"),
                }
            )

    # 관광지 쌍은 양방향 중 더 짧은 값을 대표값으로 사용한다.
    attraction_pair_edges: list[dict[str, Any]] = []
    for index, origin_id in enumerate(attraction_ids):
        for destination_id in attraction_ids[index + 1 :]:
            if origin_id == destination_id:
                continue
            forward = (matrix.get(origin_id) or {}).get(destination_id)
            reverse = (matrix.get(destination_id) or {}).get(origin_id)
            cell = _pick_better_cell(forward, reverse)
            if not cell:
                continue
            attraction_pair_edges.append(
                {
                    "origin_name": id_to_name.get(origin_id, origin_id),
                    "origin_place_id": origin_id,
                    "destination_name": id_to_name.get(destination_id, destination_id),
                    "destination_place_id": destination_id,
                    "distance_m": _as_int(cell.get("distance_m")),
                    "duration_s": _as_int(cell.get("duration_s")),
                    "condition": cell.get("condition"),
                }
            )

    accommodation_edges.sort(
        key=lambda edge: (
            float(edge["distance_m"]) if edge["distance_m"] is not None else float("inf"),
            float(edge["duration_s"]) if edge["duration_s"] is not None else float("inf"),
        )
    )
    attraction_pair_edges.sort(
        key=lambda edge: (
            float(edge["distance_m"]) if edge["distance_m"] is not None else float("inf"),
            float(edge["duration_s"]) if edge["duration_s"] is not None else float("inf"),
        )
    )

    total_budget = max_edges
    accommodation_budget = min(len(accommodation_edges), total_budget // 3)
    if accommodation_budget == 0 and accommodation_edges and total_budget > 0:
        accommodation_budget = 1

    remaining_budget = max(0, total_budget - accommodation_budget)
    near_budget = remaining_budget // 2
    far_budget = remaining_budget - near_budget

    accommodation_slice = accommodation_edges[:accommodation_budget]
    nearby_slice = attraction_pair_edges[:near_budget]
    remaining_pairs = attraction_pair_edges[near_budget:]
    far_slice = list(reversed(remaining_pairs))[:far_budget]

    return {
        "accommodation_to_attraction": accommodation_slice,
        "nearby_attraction_pairs": nearby_slice,
        "far_attraction_pairs": far_slice,
    }


def _calculate_block_usage_rate(outline_draft: dict[str, Any]) -> float:
    days = outline_draft.get("days") or []
    if not isinstance(days, list) or not days:
        return 0.0

    normal_days = [day for day in days if isinstance(day, dict) and day.get("day_type") == "normal"]
    target_days = normal_days if normal_days else [day for day in days if isinstance(day, dict)]

    available_sum = 0
    activity_sum = 0
    for day in target_days:
        try:
            available_sum += int(day.get("available_blocks", 0) or 0)
            activity_sum += int(day.get("activity_blocks", 0) or 0)
        except (TypeError, ValueError):
            continue

    if available_sum <= 0:
        return 0.0
    return activity_sum / available_sum
