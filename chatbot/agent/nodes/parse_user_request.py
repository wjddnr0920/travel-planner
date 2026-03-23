from __future__ import annotations

"""
parse_user_request 노드.

이 노드는 템플릿 기반 문자열 입력을 그래프에서 공통으로 쓰는 정규화 상태로 변환한다.
현재 프로젝트의 입력 계약은 "키: 값" 텍스트이며,
초안 생성 노드가 바로 사용할 수 있도록 day_calendar와 attraction_candidates도 같이 만든다.
"""

import re
from datetime import date, timedelta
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
        # 1) 템플릿 텍스트를 키-값 dict로 변환한다.
        #    예: "여행 시작일: 2026-04-01"
        fields = _parse_key_value_lines((state.get("user_request_text") or "").strip())

        # 2) 필수 필드 누락을 먼저 점검한다.
        #    이후 단계에서 필수값 누락으로 인한 연쇄 에러를 막기 위해 조기 반환한다.
        missing = [key for key in REQUIRED_KEYS if not fields.get(key, "").strip()]
        if missing:
            return {
                "errors": [f"required template fields are missing: {', '.join(missing)}"],
            }

        try:
            # 3) 날짜/교통수단/리스트 필드를 표준 스키마로 변환한다.
            start_date = date.fromisoformat(fields["여행 시작일"].replace(".", "-").replace("/", "-"))
            end_date = date.fromisoformat(fields["여행 종료일"].replace(".", "-").replace("/", "-"))
            if end_date < start_date:
                raise ValueError("여행 종료일은 시작일 이후여야 합니다.")

            transport_preference = _normalize_transport(fields["교통 수단"])
            if transport_preference == "unknown":
                raise ValueError("교통 수단은 대중교통/렌터카/혼합 중 하나로 입력해 주세요.")

            destinations = _split_items(fields["여행 도시"])
            places = _split_items(fields["관광지"])
            accommodations = _split_items(fields["숙소"])
            day_calendar = _build_day_calendar(start_date=start_date, end_date=end_date)

            return {
                "travel_request": {
                    "start_date": start_date.isoformat(),
                    "end_date": end_date.isoformat(),
                    "days": (end_date - start_date).days + 1,
                    "destinations": destinations,
                    "transport_preference": transport_preference,
                    "places": places,
                    "accommodations": accommodations,
                },
                # draft_travel_outline에서 블록 배치를 바로 수행할 수 있도록
                # 일자별 day_type/가용 블록을 미리 계산해 둔다.
                "day_calendar": day_calendar,
                # 관광지는 블록 비용 계산에 필요한 최소 메타데이터를 함께 저장한다.
                "attraction_candidates": [_to_attraction_candidate(name) for name in places],
                "accommodation_candidates": accommodations,
            }
        except Exception as exc:
            return {
                "errors": [str(exc)],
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
    # 쉼표/슬래시/가운뎃점/접속사 기반으로 분리한다.
    # 중복 공백 정리 후 빈 문자열은 제외한다.
    parts = re.split(r"[,/|·;]| 그리고 | 및 ", raw_value)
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


def _build_day_calendar(start_date: date, end_date: date) -> list[dict[str, Any]]:
    """
    시작일~종료일 범위를 순회하며 day_calendar를 구성한다.

    규칙:
    - 첫날/마지막날은 travel day로 두고 기본 2블록을 부여한다.
    - 그 외 날짜는 normal day로 두고 기본 4블록을 부여한다.
    - 1박 1일(하루 여행)인 경우에는 이동일 성격이 강하므로 travel day(2블록)로 둔다.
    """
    total_days = (end_date - start_date).days + 1
    day_calendar: list[dict[str, Any]] = []

    for i in range(total_days):
        current_date = start_date + timedelta(days=i)
        is_edge_day = i == 0 or i == total_days - 1
        day_type = "travel" if is_edge_day else "normal"

        day_calendar.append(
            {
                "day_index": i + 1,
                "date": current_date.isoformat(),
                "day_type": day_type,
                "available_blocks": 2 if day_type == "travel" else 4,
                # 현재 입력 템플릿에는 시간창 정보가 없어서 None으로 유지한다.
                "arrival_window": None,
                "departure_window": None,
            }
        )

    return day_calendar


def _to_attraction_candidate(name: str) -> dict[str, Any]:
    """
    관광지 문자열을 블록 배치에 필요한 후보 구조로 정규화한다.

    block_cost 규칙은 요청하신 초안 프롬프트 규칙에 맞추며,
    사용자가 별도 분류 정보를 주지 않았기 때문에 이름 키워드 기반 휴리스틱으로 분류한다.
    """
    category, block_cost = _classify_attraction(name)
    return {
        "name": name,
        "category": category,
        "priority": _infer_priority(name),
        "block_cost": block_cost,
        "area": _infer_area(name),
    }


def _classify_attraction(name: str) -> tuple[str, int]:
    text = name.lower()

    # theme park / special district / special region / far poi를 2블록으로 본다.
    theme_park_keywords = ("유니버설", "universal", "디즈니", "disney", "theme park", "놀이공원")
    special_district_keywords = ("타운", "거리", "시장", "district", "street", "town")
    special_region_keywords = ("교토", "오사카", "도쿄", "region")
    far_poi_keywords = ("근교", "day trip", "원거리", "외곽")

    if any(keyword in text for keyword in theme_park_keywords):
        return "theme_park", 2
    if any(keyword in text for keyword in special_district_keywords):
        return "special_district", 2
    if any(keyword in text for keyword in special_region_keywords) and len(text) <= 8:
        return "special_region", 2
    if any(keyword in text for keyword in far_poi_keywords):
        return "far_poi", 2
    return "landmark", 1


def _infer_priority(name: str) -> str:
    text = name.lower()
    if any(keyword in text for keyword in ("must", "필수", "핵심", "꼭")):
        return "must"
    if any(keyword in text for keyword in ("high", "우선", "중요")):
        return "high"
    if any(keyword in text for keyword in ("optional", "선택")):
        return "optional"
    return "normal"


def _infer_area(name: str) -> str | None:
    """
    area는 정밀 지오코딩이 아닌 단순 그룹화 힌트 용도다.
    이름 앞부분 토큰을 사용해 동선 단순화를 위한 약한 힌트만 제공한다.
    """
    tokens = re.split(r"\s+|-|,|\(|\)|/|·", name.strip())
    tokens = [token for token in tokens if token]
    if not tokens:
        return None
    return tokens[0]
