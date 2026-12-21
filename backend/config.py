"""환경변수 설정과 단계별 LLM 설정."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

# 실행 위치와 관계없이 저장소 루트의 .env를 읽음
ENV_FILE = Path(__file__).resolve().parent.parent / ".env"


class Settings(BaseSettings):
    """환경변수와 루트 .env에서 읽는 설정. 이미 설정된 환경변수가 .env보다 우선한다."""

    model_config = SettingsConfigDict(
        env_file=ENV_FILE,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # 키가 없어도 import·테스트는 가능하고, 실제 서비스 객체를 만들 때 확인한다
    google_api_key: str | None = None  # Gemini
    google_maps_api_key: str | None = None  # Places API
    database_url: str | None = None  # Supabase Session pooler 연결 문자열
    supabase_url: str | None = None  # Supabase 프로젝트 주소(Storage 사진의 공개 주소·올리기)
    supabase_secret_key: str | None = None  # Supabase secret key(Storage에 사진 올리기)
    browser_use_api_key: str | None = None  # Browser Use(교통 조회 브라우저 빌리기)
    # 구글 로그인(OAuth): 클라이언트 ID·보안 비밀번호와 사이트 주소(구글에서 돌아올 주소를 만든다)
    google_client_id: str | None = None
    google_client_secret: str | None = None
    site_url: str | None = None
    # 교통 조회 방식. browser: 빌린 브라우저(평소), agent: 구글맵이 바뀌어 browser가 먹통일 때 쓰는 에이전트 조회
    transit_lookup: Literal["browser", "agent"] = "browser"
    # AI 기능(AI 추천 일정, AI 동선)을 여는지. 서비스에서는 아직 열지 않아 적지 않으면 AI 실행을 거절하고, 개발용은 .env에 true를 적는다.
    # 시간표는 AI를 쓰지 않아 상관없다. 화면에도 같은 뜻의 값(VITE_AI_ENABLED)이 있어 함께 바꾼다
    ai_enabled: bool = False
    # AI 사용권을 세지 않는 계정 ID(마스터 계정). 쉼표로 나눈다. 저장소에는 적지 않고 .env에만 둔다
    ai_unlimited_user_ids: str = ""
    # AI로 만들 수 있는 여행의 최대 일수(AI 추천 일정, AI 동선). 배포용은 5일이고 개발용은 .env에 8을 적는다.
    # 직접 만드는 일정의 상한(rules.MAX_TRIP_DAYS)보다 길게 적지 않는다
    ai_max_trip_days: int = 5
    # 서버가 동시에 돌리는 AI 실행(단계 하나) 수. 나머지는 차례를 기다린다. 한 실행 안에서도 날짜별 처리가 병렬이라 늘리면
    # 외부 호출도 함께 늘어난다. 시간표 단계는 실행마다 브라우저를 하나 빌리므로 Browser Use 계정의 동시 세션 한도를 넘지 않게 둔다
    ai_max_concurrent_runs: int = 2
    # 식당 후기의 원문 게시글 주소를 응답에 넣을지. 배포용은 개인 정보 보호를 위해 넣지 않고(적지 않으면 false),
    # 개발용은 .env에 true를 적어 원문을 확인한다
    show_post_links: bool = False


@lru_cache
def get_settings() -> Settings:
    # 프로세스당 한 번만 읽음
    return Settings()


# 단계별 LLM 설정. 모델이나 옵션을 바꿀 때는 여기만 수정
LLM_SETTINGS = {
    "city_planning": {"model": "google_genai:gemini-3.8-flash"},
    "place_planning": {
        "model": "google_genai:gemini-4-hydrogen",
        "thinking_level": "medium",
    },
    "airport_selection": {"model": "google_genai:gemini-3.8-flash"},
    "activity_filling": {
        "model": "google_genai:gemini-4-hydrogen",
        "thinking_level": "medium",
    },
    "route_optimization": {
        "model": "google_genai:gemini-4-neon",
        "thinking_level": "medium",
    },
    "transit_parsing": {"model": "google_genai:gemini-3.5-flash-lite"},
    "review_polish": {
        "model": "google_genai:gemini-4-hydrogen",
        "thinking_level": "medium",
    },
}

# 관람 시간 조사 모델과 생각 수준. 검색 도구와 JSON 응답 형식을 함께 보내야 해서 LangChain이 아닌 Gemini SDK로 부른다
STAY_TIME_MODEL = "gemini-4-hydrogen"
STAY_TIME_THINKING_LEVEL = "low"

# 에이전트 교통 조회(TRANSIT_LOOKUP=agent)의 Browser Use 모델. 해석 모델은 LLM_SETTINGS의 transit_parsing
BROWSER_USE_MODEL = "bu-ultrafast"
