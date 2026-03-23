from __future__ import annotations

import json
from typing import Any, Callable

from langchain_core.messages import HumanMessage, SystemMessage

from ..state import TravelPlanState
from .llm_utils import build_default_llm


FINALIZE_ITINERARY_SYSTEM_PROMPT = """
너는 “여행 일정 정리 노드”다.
입력으로 제공된 daily_plans를 사용자에게 전달하기 쉬운 최종 시간표로 정리한다.

[핵심 규칙]
1) 입력에 없는 새로운 관광지/장소를 만들지 않는다.
2) 각 날짜별로 시간순 정렬된 일정표를 제공한다.
3) 이동 구간이 있으면 이동시간/환승정보를 간단히 반영한다.
4) 일정이 과밀하거나 불확실한 경우 주의사항 섹션에 명시한다.
5) 한국어로 작성한다.

[출력 형식]
- 마크다운만 출력한다.
- 최소 구성:
  - 여행 개요
  - 날짜별 시간표(표 형식)
  - 주의사항/권장사항
""".strip()


def build_finalize_itinerary_node() -> Callable[[TravelPlanState], dict[str, Any]]:
    def finalize_itinerary(state: TravelPlanState) -> dict[str, Any]:
        daily_plans = state.get("daily_plans") or []
        daily_plans = sorted(
            [dict(plan) for plan in daily_plans if isinstance(plan, dict)],
            key=lambda plan: int(plan.get("day_index", 0) or 0),
        )

        if not daily_plans:
            fallback_markdown = "## 여행 일정\n\n생성된 일차별 일정이 없어 최종 시간표를 만들지 못했습니다."
            return {
                "final_response": fallback_markdown,
                "final_itinerary": {"daily_plans": [], "warnings": ["daily_plans is empty"]},
            }

        final_response, llm_error = _invoke_finalize_llm(
            travel_request=state.get("travel_request") or {},
            outline_draft=state.get("outline_draft") or {},
            daily_plans=daily_plans,
        )
        if llm_error:
            final_response = _build_fallback_markdown(daily_plans=daily_plans)
            return {
                "final_response": final_response,
                "final_itinerary": {
                    "outline_draft": state.get("outline_draft") or {},
                    "daily_plans": daily_plans,
                },
                "errors": [llm_error],
            }

        return {
            "final_response": final_response,
            "final_itinerary": {
                "outline_draft": state.get("outline_draft") or {},
                "daily_plans": daily_plans,
            },
        }

    return finalize_itinerary


def _invoke_finalize_llm(
    *,
    travel_request: dict[str, Any],
    outline_draft: dict[str, Any],
    daily_plans: list[dict[str, Any]],
) -> tuple[str, str | None]:
    llm = build_default_llm()

    llm_input = {
        "travel_request": travel_request,
        "outline_draft": outline_draft,
        "daily_plans": daily_plans,
    }
    messages = [
        SystemMessage(content=FINALIZE_ITINERARY_SYSTEM_PROMPT),
        HumanMessage(
            content=(
                "입력 데이터(JSON):\n"
                f"{json.dumps(llm_input, ensure_ascii=False, indent=2)}\n\n"
                "마크다운 본문만 출력해."
            )
        ),
    ]

    try:
        response = llm.invoke(messages)
    except Exception as exc:
        return "", f"finalize_itinerary llm invoke failed: {exc}"

    text = getattr(response, "content", "") or ""
    if not isinstance(text, str):
        text = str(text)
    if not text.strip():
        return "", "finalize_itinerary llm returned empty content"
    return text.strip(), None


def _build_fallback_markdown(*, daily_plans: list[dict[str, Any]]) -> str:
    lines: list[str] = []
    lines.append("## 여행 일정")
    lines.append("")
    lines.append("LLM 응답 실패로 기본 형식 시간표를 제공합니다.")
    lines.append("")

    for plan in daily_plans:
        day_index = int(plan.get("day_index", 0) or 0)
        date_text = plan.get("date") or "날짜 미정"
        day_type = plan.get("day_type", "normal")
        summary = plan.get("summary", "")
        warnings = plan.get("warnings", []) if isinstance(plan.get("warnings"), list) else []
        timetable = plan.get("timetable", []) if isinstance(plan.get("timetable"), list) else []

        lines.append(f"### Day {day_index} ({date_text}, {day_type})")
        if summary:
            lines.append(f"- 요약: {summary}")
        lines.append("")
        lines.append("| 시간 | 구분 | 내용 | 위치 | 비고 |")
        lines.append("|---|---|---|---|---|")

        if not timetable:
            lines.append("| - | - | 일정 없음 | - | - |")
        else:
            for row in timetable:
                if not isinstance(row, dict):
                    continue
                time_range = f"{row.get('start_time', '-')}" + " - " + f"{row.get('end_time', '-')}"
                lines.append(
                    f"| {time_range} | {row.get('type', '-')} | {row.get('title', '-')} | "
                    f"{row.get('location', '-')} | {row.get('notes', '-')} |"
                )
        lines.append("")

        if warnings:
            lines.append("- 주의사항:")
            for warning in warnings:
                lines.append(f"  - {warning}")
            lines.append("")

    return "\n".join(lines).strip()
