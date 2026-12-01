"""단계별 LLM 생성."""

from langchain.chat_models import init_chat_model
from langchain_core.language_models import BaseChatModel

from backend.config import LLM_SETTINGS


class LlmFactory:
    def __init__(self, api_key: str | None):
        if not api_key:
            raise RuntimeError("GOOGLE_API_KEY 환경 변수가 설정되지 않았습니다.")

        self._api_key = api_key

    def create(self, stage: str) -> BaseChatModel:
        # 단계 이름으로 설정을 찾아 모델 생성
        settings = dict(LLM_SETTINGS[stage])
        return init_chat_model(settings.pop("model"), api_key=self._api_key, **settings)
