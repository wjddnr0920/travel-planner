from __future__ import annotations

from typing import Any, Callable

from ..state import TravelPlanState


def build_route_days_node() -> Callable[[TravelPlanState], dict[str, Any]]:
    def route_days(state: TravelPlanState) -> dict[str, Any]:
        """
        outline의 day 단위를 병렬 처리 가능한 작업(day_job) 리스트로 변환한다.

        이 노드는 실제 상세 동선을 만들지 않고,
        다음 노드(plan_single_day_route)가 필요한 입력만 정리하는 역할만 수행한다.
        """
        outline_days = (state.get("outline_draft") or {}).get("days") or []
        day_jobs: list[dict[str, Any]] = []

        for raw_day in outline_days:
            if not isinstance(raw_day, dict):
                continue
            day_jobs.append(
                {
                    "day_index": int(raw_day.get("day_index", 0) or 0),
                    "date": raw_day.get("date"),
                    "day_type": raw_day.get("day_type", "normal"),
                    "available_blocks": int(raw_day.get("available_blocks", 4) or 4),
                    "items": raw_day.get("items", []) if isinstance(raw_day.get("items"), list) else [],
                    "activity_blocks": int(raw_day.get("activity_blocks", 0) or 0),
                }
            )

        # LLM 출력이 비어 있는 경우에도 그래프가 종료 가능하도록 빈 리스트를 허용한다.
        return {
            "day_jobs": day_jobs,
        }

    return route_days
