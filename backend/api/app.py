"""API 서버(FastAPI).

`uv run uvicorn backend.api.app:app --port 8001 --reload`로 실행한다. LangSmith trace를 남기려면
`--env-file .env`를 붙여 .env의 LANGSMITH_* 값을 환경변수로 올린다(설정은 .env를 환경변수로 올리지 않고 읽는다).
프론트 개발 서버는 `/api/v2` 요청을 이 서버로 보낸다.
시작할 때 DB 연결 하나로 외부 서비스 묶음·여행 저장소·AI 사용권 저장소·실행기를 만들고, 로그인 확인기·구글 로그인과
AI 기능을 여는지·AI 사용권을 세지 않는 계정(마스터)·AI 최대 일수를 읽고, 지난번에 멈춘 실행을 실패로 바꾼다(사용권을 쓴 실행은 돌려준다).
끝날 때 정리한다.
"""

import logging
from collections.abc import AsyncIterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from uuid import UUID

from fastapi import FastAPI

from backend.api.ai_credits import router as ai_credits_router
from backend.api.airports import router as airports_router
from backend.api.auth import TokenVerifier
from backend.api.auth import router as auth_router
from backend.api.google_login import GoogleLogin
from backend.api.google_login import router as google_login_router
from backend.api.restaurants import router as restaurants_router
from backend.api.runner import TripRunner
from backend.api.saved_restaurants import router as saved_restaurants_router
from backend.api.trips import router as trips_router
from backend.config import get_settings
from backend.repositories.ai_credits import AiCreditRepository
from backend.repositories.db import create_db_engine
from backend.repositories.trips import TripRepository
from backend.services.container import build_services

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    # 노드·서비스의 진행 로그(INFO)를 서버 로그에 남긴다
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )

    settings = get_settings()
    engine = create_db_engine(settings.database_url)
    executor = ThreadPoolExecutor(
        max_workers=settings.ai_max_concurrent_runs,
        thread_name_prefix="trip-run",
    )

    app.state.services = build_services(settings, engine)
    app.state.trips = TripRepository(engine)
    app.state.ai_credits = AiCreditRepository(engine)
    app.state.ai_enabled = settings.ai_enabled
    app.state.unlimited_ai_users = frozenset(
        UUID(user_id.strip()) for user_id in settings.ai_unlimited_user_ids.split(",") if user_id.strip()
    )
    app.state.ai_max_trip_days = settings.ai_max_trip_days
    app.state.show_post_links = settings.show_post_links
    app.state.runner = TripRunner(app.state.services, app.state.trips, executor)
    if not settings.supabase_url:
        raise RuntimeError("SUPABASE_URL 환경 변수가 설정되지 않았습니다.")
    app.state.token_verifier = TokenVerifier.for_supabase(settings.supabase_url)
    # 세 값이 모두 있어야 구글로 보낼 수 있다. 없으면 로그인할 때 알린다
    google_values = (settings.google_client_id, settings.google_client_secret, settings.site_url)
    app.state.google_login = GoogleLogin(*google_values) if all(google_values) else None

    # 지난번 서버가 꺼질 때 대기·실행 중이던 실행은 화면에서 다시 시도할 수 있게 실패로 바꾼다
    interrupted = app.state.runner.fail_interrupted_runs()
    if interrupted:
        logger.warning("[서버 시작] 중단된 실행 %d건을 실패로 바꿈", interrupted)

    yield

    # 대기 중인 실행은 취소한다. 실행 중이던 실행은 다음에 서버를 시작할 때 실패로 바뀐다
    executor.shutdown(wait=False, cancel_futures=True)
    engine.dispose()


def create_app() -> FastAPI:
    app = FastAPI(title="여행 계획 API", lifespan=lifespan)
    app.include_router(trips_router, prefix="/api/v2")
    app.include_router(airports_router, prefix="/api/v2")
    app.include_router(restaurants_router, prefix="/api/v2")
    app.include_router(saved_restaurants_router, prefix="/api/v2")
    app.include_router(auth_router, prefix="/api/v2")
    app.include_router(google_login_router, prefix="/api/v2")
    app.include_router(ai_credits_router, prefix="/api/v2")
    return app


app = create_app()
