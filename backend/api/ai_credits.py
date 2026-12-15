"""AI 사용권 API: 로그인한 계정의 남은 AI 실행 횟수와 AI로 만들 수 있는 최대 일수.
화면의 머리글·상단 메뉴 칩과 AI 버튼, 여행 정보 입력의 날짜 달력이 쓴다."""

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from backend.api.auth import CurrentUser
from backend.repositories.ai_credits import korea_today

router = APIRouter(tags=["ai-credits"])


class AiCredits(BaseModel):
    unlimited: bool = Field(description="사용권을 세지 않는 계정(마스터)인지")
    balance: int | None = Field(description="오늘 남은 횟수. 제한 없는 계정은 None")
    max_trip_days: int = Field(description="AI로 만들 수 있는 여행의 최대 일수. 제한 없는 계정도 같다")


@router.get("/ai-credits")
def get_ai_credits(user: CurrentUser, request: Request) -> AiCredits:
    """남은 AI 사용권과 최대 일수. 아직 쓴 적이 없으면 가입 횟수, 날짜(한국 시간)가 바뀌었으면 채운 뒤의 횟수다."""
    state = request.app.state
    unlimited = user.id in state.unlimited_ai_users
    return AiCredits(
        unlimited=unlimited,
        balance=None if unlimited else state.ai_credits.balance(user.id, korea_today()),
        max_trip_days=state.ai_max_trip_days,
    )
