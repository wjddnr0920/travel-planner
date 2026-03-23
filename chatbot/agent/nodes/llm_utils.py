from __future__ import annotations

import json
import os
from typing import Any

from langchain_openai import ChatOpenAI
from dotenv import load_dotenv

def build_default_llm() -> ChatOpenAI:
    """
    그래프 노드에서 공통으로 사용할 ChatOpenAI 인스턴스를 만든다.

    환경변수 정책:
    - OPENAI_MODEL이 있으면 해당 값을 사용
    - 없으면 사용자 요청에 맞춰 gpt-4o를 기본값으로 사용
    - OPENAI_TEMPERATURE가 있으면 float로 파싱해서 사용
    """
    _ = load_dotenv()
    model_name = os.getenv("OPENAI_MODEL", "gpt-4o")

    raw_temperature = os.getenv("OPENAI_TEMPERATURE", "0")
    try:
        temperature = float(raw_temperature)
    except ValueError:
        temperature = 0.0

    return ChatOpenAI(model=model_name, temperature=temperature)


def parse_json_text(raw_text: str) -> tuple[dict[str, Any], str | None]:
    """
    LLM 응답 텍스트에서 JSON 객체를 안전하게 파싱한다.

    실패 시:
    - 빈 dict를 반환
    - 두 번째 반환값(error)에 실패 사유를 담는다.
    """
    text = (raw_text or "").strip()
    if not text:
        return {}, "empty response"

    # ```json ... ``` 형태로 감싸진 경우를 제거한다.
    if text.startswith("```"):
        lines = text.splitlines()
        if len(lines) >= 2 and lines[0].startswith("```") and lines[-1].startswith("```"):
            text = "\n".join(lines[1:-1]).strip()

    try:
        parsed = json.loads(text)
        if isinstance(parsed, dict):
            return parsed, None
        return {}, "parsed value is not a JSON object"
    except json.JSONDecodeError:
        # 모델이 설명 문장을 앞뒤에 붙인 경우를 대비해
        # 첫 '{'와 마지막 '}' 사이를 다시 파싱한다.
        start = text.find("{")
        end = text.rfind("}")
        if start >= 0 and end > start:
            candidate = text[start : end + 1]
            try:
                parsed = json.loads(candidate)
                if isinstance(parsed, dict):
                    return parsed, None
                return {}, "parsed value is not a JSON object"
            except json.JSONDecodeError as exc:
                return {}, f"json decode error: {exc}"
        return {}, "json object not found in response"
