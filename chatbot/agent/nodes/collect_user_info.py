import re
from typing import Literal

from chatbot.agent.state import TripSpec, TripState
from chatbot.agent.nodes.helpers import dedupe_keep_order, fail_state_update


_DURATION_PATTERN = re.compile(r"^\s*(\d+)\s*박\s*(\d+)\s*일\s*$")

# UI 문구/동의어를 내부 표준값으로 매핑한다.
_PACE_ALIAS: dict[str, Literal["tight", "relaxed"]] = {
    "tight": "tight",
    "빼곡한 일정 선호": "tight",
    "빡빡한 일정 선호": "tight",
    "빡센 일정 선호": "tight",
    "빡세게": "tight",
    "relaxed": "relaxed",
    "널널한 일정 선호": "relaxed",
    "여유로운 일정 선호": "relaxed",
    "여유롭게": "relaxed",
}


def _parse_duration(duration_text: str) -> tuple[int, int]:
    """
    '2박3일' 형식 문자열을 nights/days 정수로 파싱한다.

    입력 폼에서 duration을 문자열로 강제하면 UI 구현이 단순해지지만,
    이후 계산(일자 분배/루프)에서는 숫자가 필요하므로 이 변환 단계가 반드시 필요하다.
    """

    match = _DURATION_PATTERN.match(duration_text or "")
    if not match:
        raise ValueError("여행 기간은 '2박3일' 형식으로 입력되어야 합니다.")

    nights = int(match.group(1))
    days = int(match.group(2))

    if nights < 0 or days <= 0:
        raise ValueError("여행 기간 숫자는 0 이상(박), 1 이상(일)이어야 합니다.")

    # 일반적인 여행 표기 규칙(1박2일, 2박3일 등)을 강제한다.
    if days != nights + 1:
        raise ValueError("여행 기간 형식이 올바르지 않습니다. 예: 1박2일, 2박3일")

    return nights, days


def _normalize_pace(raw_pace: str) -> Literal["tight", "relaxed"]:
    """
    사용자 pace 텍스트를 tight/relaxed로 표준화한다.
    """

    key = (raw_pace or "").strip().lower()
    if key in _PACE_ALIAS:
        return _PACE_ALIAS[key]

    # lower() 적용 전 원문 키도 확인(한글은 대소문자 개념이 없어서 그대로 들어온다).
    original = (raw_pace or "").strip()
    if original in _PACE_ALIAS:
        return _PACE_ALIAS[original]

    raise ValueError("선호 일정(pace) 값이 정의된 옵션에 없습니다.")


def collect_user_info(state: TripState) -> TripState:
    """
    [노드 1] 사용자 정보 수집/정규화.

    역할:
    1) trip_form의 필수 필드가 비어있는지 검증
    2) duration 문자열 파싱
    3) pace를 표준값으로 정규화
    4) 이후 노드가 바로 쓸 수 있게 trip_spec 생성

    LLM 없이 수행하는 순수 규칙 기반 노드다.
    """

    node_name = "collect_user_info"
    form = state.get("trip_form") or {}

    required_labels = {
        "destination": "여행을 떠나고 싶은 지역",
        "duration": "여행 기간",
        "styles": "여행 스타일",
        "pace": "선호하는 여행 일정",
    }

    missing_fields: list[str] = []
    for key, label in required_labels.items():
        value = form.get(key)
        if value is None:
            missing_fields.append(label)
            continue
        if isinstance(value, str) and not value.strip():
            missing_fields.append(label)
            continue
        if isinstance(value, list) and not dedupe_keep_order(value):
            missing_fields.append(label)
            continue

    if missing_fields:
        return fail_state_update(
            state,
            node_name,
            f"필수 입력 누락: {', '.join(missing_fields)}",
        )

    try:
        nights, days = _parse_duration(str(form.get("duration", "")))
        pace = _normalize_pace(str(form.get("pace", "")))
    except ValueError as exc:
        return fail_state_update(state, node_name, str(exc))

    trip_spec: TripSpec = {
        "destination": str(form.get("destination", "")).strip(),
        "nights": nights,
        "days": days,
        "styles": dedupe_keep_order(form.get("styles", [])),
        "pace": pace,
        "desired_places": dedupe_keep_order(form.get("desired_places", [])),
        "hotel": (str(form.get("hotel", "")).strip() or None),
    }

    return {
        "trip_spec": trip_spec,
        "status": "in_progress",
        "failed_node": None,
        "errors": [],
    }
