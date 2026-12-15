"""AI 사용권 저장소.

계정마다 남은 AI 실행 횟수(ai_credits)를 센다. 처음 쓸 때 AI_CREDITS_ON_SIGNUP회로 시작하고,
날짜(한국 시간)가 바뀐 뒤 AI_CREDITS_DAILY회보다 적으면 그만큼 채운다(더 많이 남아 있으면 그대로).
사용권은 실행을 만드는 트랜잭션 안에서 쓰고(use_ai_credit), 사용권을 쓴 실행이 실패로 끝나면 실패로 바꾸는 쿼리에서 돌려준다
(REFUND_FAILED_RUNS). 둘 다 TripRepository가 부른다.
"""

from dataclasses import dataclass
from datetime import date, datetime
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import Connection, Engine, text

from backend.rules import AI_CREDITS_DAILY, AI_CREDITS_ON_SIGNUP, AI_CREDITS_TIMEZONE_NAME


class NoAiCredits(Exception):
    """남은 AI 사용권이 없어 실행을 만들지 않았다."""


@dataclass(frozen=True)
class AiCharge:
    # 사용권을 쓸 계정과 오늘(한국 시간) 날짜
    owner_id: UUID
    today: date


def korea_today() -> date:
    """사용권을 채우는 기준 날짜(한국 시간)."""
    return datetime.now(ZoneInfo(AI_CREDITS_TIMEZONE_NAME)).date()


# 날짜가 바뀌었으면 채운 뒤의 남은 횟수
REFILLED_BALANCE = "case when refilled_on < :today then greatest(balance, :daily) else balance end"

# 실패로 바꾼 실행(앞선 CTE failed의 trip_id·charged) 가운데 사용권을 쓴 실행만큼 여행 주인에게 돌려준다
REFUND_FAILED_RUNS = """
    update public.ai_credits c
    set balance = c.balance + refund.runs
    from (
        select t.owner_id, count(*) as runs
        from failed f
        join public.trips t on t.id = f.trip_id
        where f.charged
        group by t.owner_id
    ) refund
    where c.user_id = refund.owner_id
"""


def use_ai_credit(conn: Connection, charge: AiCharge) -> None:
    """트랜잭션 안에서 사용권 1회를 쓴다. 처음이면 가입 횟수로 만들고, 날짜가 바뀌었으면 먼저 채운다.

    남은 횟수가 없으면 NoAiCredits를 올려 부른 쪽 트랜잭션을 되돌린다.
    계정 행을 잠근 채 확인하고 줄여서, 동시에 눌러도 남은 횟수보다 더 쓰지 않는다.
    """
    params = {
        "user_id": str(charge.owner_id),
        "today": charge.today,
        "signup": AI_CREDITS_ON_SIGNUP,
        "daily": AI_CREDITS_DAILY,
    }
    conn.execute(
        text(
            """
            insert into public.ai_credits (user_id, balance, refilled_on)
            values (:user_id, :signup, :today)
            on conflict (user_id) do nothing
            """
        ),
        params,
    )
    used = conn.execute(
        text(
            f"""
            update public.ai_credits
            set balance = {REFILLED_BALANCE} - 1, refilled_on = :today
            where user_id = :user_id and {REFILLED_BALANCE} > 0
            returning balance
            """
        ),
        params,
    ).one_or_none()
    if used is None:
        raise NoAiCredits


class AiCreditRepository:
    def __init__(self, engine: Engine):
        self._engine = engine

    def balance(self, owner_id: UUID, today: date) -> int:
        """남은 횟수. 날짜가 바뀌었으면 채운 뒤의 횟수이고, 아직 쓴 적이 없으면 가입 횟수다. 저장하지는 않는다."""
        with self._engine.connect() as conn:
            value = conn.execute(
                text(f"select {REFILLED_BALANCE} from public.ai_credits where user_id = :user_id"),
                {"user_id": str(owner_id), "today": today, "daily": AI_CREDITS_DAILY},
            ).scalar_one_or_none()

        return AI_CREDITS_ON_SIGNUP if value is None else value
