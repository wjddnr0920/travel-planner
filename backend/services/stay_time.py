"""관광지 관람 시간 조사(Gemini + Google 검색).

LangChain 구조화 출력에 검색 도구를 함께 붙이면 Gemini가 검색을 거의 하지 않아,
이 단계만 Gemini SDK의 Interactions API로 검색 도구와 JSON 응답 형식을 한 번에 보낸다.
"""

from functools import partial

from google import genai
from google.genai import interactions
from langchain_core.runnables.config import ContextThreadPoolExecutor
from langsmith import traceable

from backend.config import STAY_TIME_MODEL, STAY_TIME_THINKING_LEVEL
from backend.models.llm_outputs import StayTimeResult
from backend.services.connection_retry import retry_on_disconnect


class StayTimeResearcher:
    def __init__(self, api_key: str | None):
        if not api_key:
            raise RuntimeError("GOOGLE_API_KEY 환경 변수가 설정되지 않았습니다.")

        self._client = genai.Client(api_key=api_key)

    def research(self, prompts: list[str]) -> list[StayTimeResult]:
        """관광지별 프롬프트를 동시에 묻고 입력 순서대로 결과를 돌려준다. 연결이 끊긴 것만 다시 묻는다."""
        # 그래프 실행 맥락을 이어받는 스레드에서 물어, LangSmith 기록이 그 실행 아래에 남게 한다
        with ContextThreadPoolExecutor(max_workers=len(prompts)) as pool:
            responses = list(pool.map(partial(retry_on_disconnect, "관람 시간 조사", self._ask), prompts))

        return [StayTimeResult.model_validate_json(response.output_text) for response in responses]

    # 응답 전체(검색 단계·검색 건수 포함)를 LangSmith에 남긴다
    @traceable(name="stay_time", run_type="llm", process_inputs=lambda inputs: {"prompt": inputs["prompt"]})
    def _ask(self, prompt: str) -> interactions.Interaction:
        return self._client.interactions.create(
            model=STAY_TIME_MODEL,
            input=prompt,
            tools=[{"type": "google_search"}],
            response_format={
                "type": "text",
                "mime_type": "application/json",
                "schema": StayTimeResult.model_json_schema(),
            },
            generation_config={"thinking_level": STAY_TIME_THINKING_LEVEL},
        )
