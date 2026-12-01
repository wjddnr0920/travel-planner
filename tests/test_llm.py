"""LLM 응답 검증 재질문(가짜 LLM 사용)."""

import logging

import pytest
from pydantic import BaseModel

from backend.services.llm import LlmValidationError, invoke_validated
from tests.fakes import FakeLlm


class Answer(BaseModel):
    value: int


def structured(responses: list[dict]):
    # 응답을 차례대로 돌려주는 가짜 구조화 출력 모델과 받은 프롬프트 기록
    llm = FakeLlm({"test": lambda prompt: responses.pop(0)})
    return llm.create("test").with_structured_output(Answer, method="json_schema"), llm.prompts["test"]


def positive(answer: Answer) -> list[str]:
    return [] if answer.value > 0 else [f"value({answer.value})는 양수여야 합니다."]


def test_returns_first_valid_response_without_retry():
    model, prompts = structured([{"value": 3}])

    assert invoke_validated(model, "질문", positive, "테스트").value == 3
    assert prompts == ["질문"]


def test_retries_with_errors_until_valid():
    # 응답 형식 오류(필드 누락)와 검증 오류 뒤에 올바른 응답
    model, prompts = structured([{}, {"value": -1}, {"value": 2}])

    assert invoke_validated(model, "질문", positive, "테스트").value == 2

    assert len(prompts) == 3
    assert prompts[1].startswith("질문\n\n[이전 응답의 오류]\n")
    assert "- 응답 형식 오류:" in prompts[1]
    assert prompts[2].endswith("- value(-1)는 양수여야 합니다.\n")


def test_logs_failed_response_with_errors(caplog):
    # 검증에 실패한 응답은 오류와 함께 로그에 남고, 형식 오류는 오류만 남는다
    model, _ = structured([{}, {"value": -1}, {"value": 2}])

    with caplog.at_level(logging.WARNING, logger="backend.services.llm"):
        invoke_validated(model, "질문", positive, "테스트")

    first, second = (record.getMessage() for record in caplog.records)
    assert first.startswith("[테스트 응답 검증 실패 1/3] 응답 형식 오류:")
    assert "\n응답:" not in first
    assert second == '[테스트 응답 검증 실패 2/3] value(-1)는 양수여야 합니다.\n응답: {"value":-1}'


def test_raises_after_two_retries():
    model, prompts = structured([{"value": 0}, {"value": -1}, {"value": -2}])

    with pytest.raises(LlmValidationError, match=r"테스트 응답 검증 실패: value\(-2\)는 양수여야 합니다\.") as error:
        invoke_validated(model, "질문", positive, "테스트")

    assert error.value.errors == ["value(-2)는 양수여야 합니다."]
    assert len(prompts) == 3
