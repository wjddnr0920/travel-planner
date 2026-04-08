import os
from typing import Iterable

from langchain_openai import ChatOpenAI

from chatbot.agent.state import TripState


def fail_state_update(state: TripState, node_name: str, message: str) -> TripState:
    """
    노드 실패 시 공통으로 쓰는 상태 업데이트 헬퍼.

    왜 필요한가?
    - 노드마다 실패 처리 코드를 반복하면, 필드 누락/형식 불일치가 쉽게 생긴다.
    - 이 함수 하나로 status/failed_node/errors 형식을 통일하면,
      그래프 라우터와 UI가 항상 같은 규칙으로 실패를 처리할 수 있다.
    """

    prev_errors = list(state.get("errors") or [])
    prev_errors.append(message)
    return {
        "status": "failed",
        "failed_node": node_name,
        "errors": prev_errors,
    }


def dedupe_keep_order(values: Iterable[str]) -> list[str]:
    """
    순서를 유지하면서 중복/빈 문자열을 제거한다.

    장소 리스트는 사용자 입력 순서가 의도를 담고 있을 수 있으므로
    set()으로 단순 중복 제거하지 않고, 입력 순서를 보존한다.
    """

    seen: set[str] = set()
    result: list[str] = []
    for value in values:
        normalized = str(value).strip()
        if not normalized:
            continue
        if normalized in seen:
            continue
        seen.add(normalized)
        result.append(normalized)
    return result


def build_chat_model() -> ChatOpenAI:
    """
    OPENAI 모델 인스턴스를 생성한다.

    설정 소스:
    - OPENAI_MODEL (기본: gpt-4o)
    - OPENAI_TEMPERATURE (기본: 0)

    get_settings()를 쓰지 않고 환경변수를 직접 읽는 이유:
    - Draft 단계 LLM 노드는 Google/NAVITIME 키가 없어도 독립적으로 동작 가능해야 한다.
    - Settings 전체 검증에 묶이면, 불필요한 필수 키 때문에 초기 노드가 막힐 수 있다.
    """

    model_name = os.getenv("OPENAI_MODEL", "gpt-4o")
    temperature = float(os.getenv("OPENAI_TEMPERATURE", "0"))
    return ChatOpenAI(model=model_name, temperature=temperature)
