from __future__ import annotations

"""
parse_user_request 노드

전제:
- 아래 6개 필드는 항상 입력된다고 가정한다.
  여행 시작일, 여행 종료일, 여행 도시, 교통 수단, 관광지, 숙소
- 입력은 user_request_text의 "키: 값" 형태다.
"""

import re
from datetime import date
from typing import Any, Callable

from ..state import TravelPlanState


REQUIRED_KEYS = (
    "여행 시작일",
    "여행 종료일",
    "여행 도시",
    "교통 수단",
    "관광지",
    "숙소",
)


def build_parse_user_request_node() -> Callable[[TravelPlanState], dict[str, Any]]:
    def parse_user_request(state: TravelPlanState) -> dict[str, Any]:
        # 1) 템플릿 텍스트를 키-값 dict로 변환
        fields = _parse_key_value_lines((state.get("user_request_text") or "").strip())

        # 2) 필수 필드 누락 검사
        missing = [key for key in REQUIRED_KEYS if not fields.get(key, "").strip()]
        if missing:
            return {
                "errors": [f"required template fields are missing: {', '.join(missing)}"],
                "next_step": "fill_place_branch",
            }

        try:
            # 3) 날짜/교통수단/리스트 필드를 표준 스키마로 변환
            start_date = date.fromisoformat(fields["여행 시작일"].replace(".", "-").replace("/", "-"))
            end_date = date.fromisoformat(fields["여행 종료일"].replace(".", "-").replace("/", "-"))
            if end_date < start_date:
                raise ValueError("여행 종료일은 시작일 이후여야 합니다.")

            transport_preference = _normalize_transport(fields["교통 수단"])
            if transport_preference == "unknown":
                raise ValueError("교통 수단은 대중교통/렌터카/혼합 중 하나로 입력해 주세요.")

            return {
                "travel_request": {
                    "start_date": start_date.isoformat(),
                    "end_date": end_date.isoformat(),
                    "days": (end_date - start_date).days + 1,
                    "destinations": _split_items(fields["여행 도시"]),
                    "transport_preference": transport_preference,
                    "places": _split_items(fields["관광지"]),
                    "accommodations": _split_items(fields["숙소"]),
                },
                "next_step": "fill_place_branch",
            }
        except Exception as exc:
            return {
                "errors": [str(exc)],
                "next_step": "fill_place_branch",
            }

    return parse_user_request


def _parse_key_value_lines(text: str) -> dict[str, str]:
    result: dict[str, str] = {}
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        sep = ":" if ":" in line else ("：" if "：" in line else None)
        if sep is None:
            continue
        key, value = line.split(sep, 1)
        result[key.strip()] = value.strip()
    return result


def _split_items(raw_value: str) -> list[str]:
    parts = re.split(r"[,/|·]| 그리고 | 및 ", raw_value)
    return [part.strip() for part in parts if part and part.strip()]


def _normalize_transport(raw_transport: str) -> str:
    text = raw_transport.strip().lower()
    has_public = any(keyword in text for keyword in ("대중교통", "지하철", "기차", "버스", "전철"))
    has_car = any(keyword in text for keyword in ("렌터카", "렌트카", "차", "자가용", "car", "driving"))
    if has_public and has_car:
        return "mixed"
    if has_public:
        return "public_transit"
    if has_car:
        return "car"
    return "unknown"
