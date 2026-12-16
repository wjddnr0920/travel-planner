"""단계별 LLM 생성과 응답 검증 재질문. 연결이 끊긴 질문은 다시 보낸다."""

import logging
from collections.abc import Callable
from typing import Any, TypeVar

from langchain.chat_models import init_chat_model
from langchain_core.exceptions import OutputParserException
from langchain_core.language_models import BaseChatModel
from pydantic import BaseModel, ValidationError

from backend.config import LLM_SETTINGS
from backend.prompts.retry import build_retry_prompt
from backend.services.connection_retry import retry_on_disconnect

logger = logging.getLogger(__name__)

# 응답 검증에 실패했을 때 오류를 붙여 다시 묻는 최대 횟수(첫 질문 제외)
MAX_VALIDATION_RETRIES = 2

# 구조화 출력 응답(Pydantic 모델)
ResponseT = TypeVar("ResponseT", bound=BaseModel)


class LlmFactory:
    def __init__(self, api_key: str | None):
        if not api_key:
            raise RuntimeError("GOOGLE_API_KEY 환경 변수가 설정되지 않았습니다.")

        self._api_key = api_key

    def create(self, stage: str) -> BaseChatModel:
        # 단계 이름으로 설정을 찾아 모델 생성
        settings = dict(LLM_SETTINGS[stage])
        return init_chat_model(settings.pop("model"), api_key=self._api_key, **settings)


class LlmValidationError(ValueError):
    """재질문까지 했지만 LLM 응답이 검증을 통과하지 못했다."""

    def __init__(self, stage_label: str, errors: list[str]):
        super().__init__(f"{stage_label} 응답 검증 실패: " + " / ".join(errors))
        self.errors = errors


def invoke_validated(
    structured_model: Any,
    prompt: str,
    validate: Callable[[ResponseT], list[str]],
    stage_label: str,
) -> ResponseT:
    """구조화 출력 응답을 검증하고, 오류가 있으면 오류를 붙여 최대 MAX_VALIDATION_RETRIES번 다시 묻는다."""
    errors: list[str] = []

    for attempt in range(1, MAX_VALIDATION_RETRIES + 2):
        current_prompt = build_retry_prompt(prompt, errors) if errors else prompt
        response_text = ""

        try:
            # 연결이 끊겨 다시 보내는 것은 같은 질문이라 재질문 횟수에 세지 않는다
            response = retry_on_disconnect(stage_label, structured_model.invoke, current_prompt)

        # 응답이 출력 스키마와 맞지 않는 경우도 같은 방식으로 다시 묻는다
        except (OutputParserException, ValidationError) as error:
            errors = [f"응답 형식 오류: {error}"]

        else:
            errors = validate(response)
            if not errors:
                return response

            # 무엇을 어겼는지 볼 수 있도록 검증에 실패한 응답을 함께 남긴다
            response_text = f"\n응답: {response.model_dump_json()}"

        logger.warning(
            "[%s 응답 검증 실패 %d/%d] %s%s",
            stage_label,
            attempt,
            MAX_VALIDATION_RETRIES + 1,
            " / ".join(errors),
            response_text,
        )

    raise LlmValidationError(stage_label, errors)
