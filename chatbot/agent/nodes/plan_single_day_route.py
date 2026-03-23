from __future__ import annotations

import json
from typing import Any, Callable

from langchain_core.messages import HumanMessage, SystemMessage

from chatbot.tools import google_places_text_search, navitime_route_transit

from ..state import TravelPlanState
from .llm_utils import build_default_llm, parse_json_text


PLAN_SINGLE_DAY_ROUTE_SYSTEM_PROMPT = """
너는 “일차별 동선 계획 생성기”다.
입력으로 주어진 day 정보, 블록 배치(items), 장소 간 대중교통 이동 결과(transit_legs)만 사용해서
현실적인 하루 시간표(JSON)를 생성한다.

[핵심 규칙]
1) 입력에 없는 새로운 관광지 이름을 만들지 않는다.
2) 이동 구간은 transit_legs 정보를 우선 사용한다.
3) 시간표는 너무 촘촘하지 않게 작성한다.
4) 점심/저녁/휴식/체크인 같은 logistics 항목은 포함 가능하다.
5) day_type이 travel이면 활동량을 줄이고 여유 있게 작성한다.
6) 한국어로 작성한다.

[출력 형식]
- 반드시 JSON 객체만 출력한다.
- 아래 키를 포함한다:
  - day_index: int
  - date: string
  - day_type: "normal" | "travel"
  - summary: string
  - timetable: [
      {
        "start_time": "HH:MM",
        "end_time": "HH:MM",
        "type": "visit|transit|meal|checkin|free_time",
        "title": "항목 제목",
        "location": "장소명 또는 구간",
        "notes": "설명"
      }
    ]
  - total_transit_min: int
  - warnings: string[]
""".strip()


def build_plan_single_day_route_node() -> Callable[[TravelPlanState], dict[str, Any]]:
    def plan_single_day_route(state: TravelPlanState) -> dict[str, Any]:
        day_job = state.get("day_job") or {}
        place_lookup = state.get("place_lookup") or {}

        errors: list[str] = []
        tool_logs: list[dict[str, Any]] = []
        warnings: list[str] = []

        if not day_job:
            return {
                "errors": ["day_job is missing in plan_single_day_route node"],
                "daily_plans": [],
            }

        ordered_places = _extract_ordered_attractions(day_job.get("items", []))
        transit_legs = _build_transit_legs(
            day_job=day_job,
            ordered_places=ordered_places,
            place_lookup=place_lookup,
            tool_logs=tool_logs,
            errors=errors,
            warnings=warnings,
        )

        llm_input = {
            "day": day_job,
            "ordered_places": ordered_places,
            "transit_legs": transit_legs,
            "transport_policy": "public_transit_only",
        }

        daily_plan, llm_error = _invoke_day_llm(llm_input)
        if llm_error:
            errors.append(llm_error)
            daily_plan = _build_fallback_day_plan(
                day_job=day_job,
                ordered_places=ordered_places,
                transit_legs=transit_legs,
                warnings=warnings,
            )

        # 최소 공통 필드가 빠진 경우를 대비해 마지막 방어 보정.
        daily_plan["day_index"] = int(daily_plan.get("day_index", day_job.get("day_index", 0)) or 0)
        daily_plan["date"] = daily_plan.get("date") or day_job.get("date")
        daily_plan["day_type"] = daily_plan.get("day_type") or day_job.get("day_type", "normal")
        if not isinstance(daily_plan.get("warnings"), list):
            daily_plan["warnings"] = []
        if warnings:
            daily_plan["warnings"] = [*daily_plan["warnings"], *warnings]

        result: dict[str, Any] = {
            "daily_plans": [daily_plan],
        }
        if errors:
            result["errors"] = errors
        if tool_logs:
            result["tool_logs"] = tool_logs
        return result

    return plan_single_day_route


def _extract_ordered_attractions(items: list[dict[str, Any]]) -> list[str]:
    """
    block_slots 기준으로 관광지 순서를 정렬한다.

    block_slots가 없는 항목은 뒤로 보내고,
    같은 슬롯이면 기존 순서를 유지한다.
    """
    normalized: list[tuple[int, int, str]] = []
    for index, item in enumerate(items):
        if not isinstance(item, dict):
            continue

        name = str(item.get("name", "")).strip()
        if not name:
            continue

        block_cost = int(item.get("block_cost", 1) or 1)
        if block_cost <= 0:
            # 관광지 블록을 기준으로 상세 동선을 만들기 때문에
            # block_cost=0(logistics성 항목)은 동선 연결 대상에서 제외한다.
            continue

        slots = item.get("block_slots") if isinstance(item.get("block_slots"), list) else []
        order = 999
        if slots:
            order = min(_slot_to_order(slot_name) for slot_name in slots)
        normalized.append((order, index, name))

    normalized.sort(key=lambda row: (row[0], row[1]))
    return [row[2] for row in normalized]


def _slot_to_order(slot_name: str) -> int:
    name = str(slot_name).strip().lower()
    if name == "b1":
        return 1
    if name == "b2":
        return 2
    if name == "b3":
        return 3
    if name == "b4":
        return 4
    if name.startswith("extra_"):
        try:
            extra_num = int(name.split("_", 1)[1])
            return 4 + extra_num
        except (TypeError, ValueError):
            return 999
    return 999


def _build_transit_legs(
    *,
    day_job: dict[str, Any],
    ordered_places: list[str],
    place_lookup: dict[str, dict[str, Any]],
    tool_logs: list[dict[str, Any]],
    errors: list[str],
    warnings: list[str],
) -> list[dict[str, Any]]:
    """
    연속 관광지 쌍에 대해 NAVITIME 대중교통 경로를 조회한다.

    현재 정책은 "only 대중교통"이므로 navitime_route_transit만 사용한다.
    """
    if len(ordered_places) < 2:
        return []

    date_text = str(day_job.get("date", "") or "")
    start_time = f"{date_text}T09:00:00" if date_text else "2026-01-01T09:00:00"

    legs: list[dict[str, Any]] = []
    for idx in range(len(ordered_places) - 1):
        from_name = ordered_places[idx]
        to_name = ordered_places[idx + 1]

        from_point = _resolve_place_point(from_name, place_lookup, tool_logs, errors)
        to_point = _resolve_place_point(to_name, place_lookup, tool_logs, errors)

        if not from_point or not to_point:
            warnings.append(f"좌표를 찾지 못해 대중교통 구간을 건너뜀: {from_name} -> {to_name}")
            continue

        payload = {
            "start_lat": from_point["latitude"],
            "start_lon": from_point["longitude"],
            "goal_lat": to_point["latitude"],
            "goal_lon": to_point["longitude"],
            "start_time": start_time,
            "limit": 1,
        }

        try:
            response = navitime_route_transit.invoke(payload)
            routes = response.get("routes", []) or []
            best = routes[0] if routes else {}
            summary = best.get("summary", {}) if isinstance(best, dict) else {}
            steps = best.get("steps", []) if isinstance(best, dict) else []
            legs.append(
                {
                    "from": from_name,
                    "to": to_name,
                    "total_time_min": summary.get("total_time_min"),
                    "total_distance_m": summary.get("total_distance_m"),
                    "transit_count": summary.get("transit_count"),
                    "fare_yen": summary.get("fare_yen"),
                    "steps": steps[:6] if isinstance(steps, list) else [],
                }
            )
            tool_logs.append(
                {
                    "node": "plan_single_day_route",
                    "tool": "navitime_route_transit",
                    "query": f"{from_name} -> {to_name}",
                    "input": payload,
                    "output_summary": {
                        "route_count": len(routes),
                        "best_total_time_min": summary.get("total_time_min"),
                    },
                }
            )
        except Exception as exc:
            errors.append(f"navitime_route_transit failed for {from_name} -> {to_name}: {exc}")
            warnings.append(f"대중교통 조회 실패 구간: {from_name} -> {to_name}")
            tool_logs.append(
                {
                    "node": "plan_single_day_route",
                    "tool": "navitime_route_transit",
                    "query": f"{from_name} -> {to_name}",
                    "input": payload,
                    "error": str(exc),
                }
            )

    return legs


def _resolve_place_point(
    place_name: str,
    place_lookup: dict[str, dict[str, Any]],
    tool_logs: list[dict[str, Any]],
    errors: list[str],
) -> dict[str, float] | None:
    """
    place_lookup에 좌표가 없으면 Places Text Search로 1회 보정 조회한다.

    병렬 노드에서 공유 상태를 덮어쓰지 않기 위해
    여기서는 로컬 반환값만 사용하고 place_lookup 자체를 수정하지 않는다.
    """
    cached = place_lookup.get(place_name) or {}
    if cached.get("latitude") is not None and cached.get("longitude") is not None:
        return {
            "latitude": float(cached["latitude"]),
            "longitude": float(cached["longitude"]),
        }

    payload = {"text_query": place_name}
    try:
        response = google_places_text_search.invoke(payload)
        places = response.get("places", []) or []
        if not places:
            return None
        top = places[0]
        tool_logs.append(
            {
                "node": "plan_single_day_route",
                "tool": "google_places_text_search",
                "query": place_name,
                "input": payload,
                "output_summary": {"result_count": len(places), "top_place_id": top.get("id")},
            }
        )
        if top.get("latitude") is None or top.get("longitude") is None:
            return None
        return {
            "latitude": float(top["latitude"]),
            "longitude": float(top["longitude"]),
        }
    except Exception as exc:
        errors.append(f"google_places_text_search failed for '{place_name}': {exc}")
        tool_logs.append(
            {
                "node": "plan_single_day_route",
                "tool": "google_places_text_search",
                "query": place_name,
                "input": payload,
                "error": str(exc),
            }
        )
        return None


def _invoke_day_llm(llm_input: dict[str, Any]) -> tuple[dict[str, Any], str | None]:
    llm = build_default_llm()

    messages = [
        SystemMessage(content=PLAN_SINGLE_DAY_ROUTE_SYSTEM_PROMPT),
        HumanMessage(
            content=(
                "입력 데이터(JSON):\n"
                f"{json.dumps(llm_input, ensure_ascii=False, indent=2)}\n\n"
                "반드시 JSON 객체만 출력해."
            )
        ),
    ]

    try:
        response = llm.invoke(messages)
    except Exception as exc:
        return {}, f"plan_single_day_route llm invoke failed: {exc}"

    content = getattr(response, "content", "") or ""
    parsed, parse_error = parse_json_text(content if isinstance(content, str) else str(content))
    if parse_error:
        return {}, f"plan_single_day_route llm json parse failed: {parse_error}"
    return parsed, None


def _build_fallback_day_plan(
    *,
    day_job: dict[str, Any],
    ordered_places: list[str],
    transit_legs: list[dict[str, Any]],
    warnings: list[str],
) -> dict[str, Any]:
    """
    LLM 실패 시 기본 시간표를 생성한다.

    시간표는 고정 간격 기반으로 만들고,
    transit_legs가 있으면 이동 이벤트를 중간에 삽입한다.
    """
    timetable: list[dict[str, Any]] = []
    hour = 9
    minute = 0

    total_transit_min = 0
    leg_by_pair = {(leg.get("from"), leg.get("to")): leg for leg in transit_legs}

    for index, place_name in enumerate(ordered_places):
        # 관광지 체류 시간은 단순 기본값(90분)으로 둔다.
        start_text = f"{hour:02d}:{minute:02d}"
        minute += 90
        hour += minute // 60
        minute = minute % 60
        end_text = f"{hour:02d}:{minute:02d}"

        timetable.append(
            {
                "start_time": start_text,
                "end_time": end_text,
                "type": "visit",
                "title": place_name,
                "location": place_name,
                "notes": "기본 체류 시간(90분)으로 배치됨",
            }
        )

        if index < len(ordered_places) - 1:
            next_place = ordered_places[index + 1]
            leg = leg_by_pair.get((place_name, next_place))
            transit_min = int((leg or {}).get("total_time_min") or 30)
            total_transit_min += transit_min

            move_start = f"{hour:02d}:{minute:02d}"
            minute += transit_min
            hour += minute // 60
            minute = minute % 60
            move_end = f"{hour:02d}:{minute:02d}"

            timetable.append(
                {
                    "start_time": move_start,
                    "end_time": move_end,
                    "type": "transit",
                    "title": f"{place_name} -> {next_place}",
                    "location": f"{place_name} -> {next_place}",
                    "notes": f"대중교통 이동 {transit_min}분",
                }
            )

    return {
        "day_index": int(day_job.get("day_index", 0) or 0),
        "date": day_job.get("date"),
        "day_type": day_job.get("day_type", "normal"),
        "summary": "LLM 응답 실패로 기본 시간표를 생성했습니다.",
        "timetable": timetable,
        "total_transit_min": total_transit_min,
        "warnings": warnings,
    }
