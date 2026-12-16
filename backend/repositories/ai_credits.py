"""AI 사용권 저장소.

계정마다 남은 AI 실행 횟수(ai_credits)를 센다. 처음 쓸 때 AI_CREDITS_ON_SIGNUP회로 시작하고,
날짜(한국 시간)가 바뀐 뒤 AI_CREDITS_DAILY회보다 적으면 그만큼 채운다(더 많이 남아 있으면 그대로).
사용권은 실행을 만드는 트랜잭션 안에서 쓴다(use_ai_credit).

실패 때문에 사용권 없이 넘어가는 것은 하루 AI_FREE_RUNS_DAILY번까지다. 실패로 끝난 실행의 사용권 돌려주기(refund_ai_credit)와
실패한 날만 다시 만들기(use_free_run)를 합쳐 세고(free_used), 날짜가 바뀌면 0부터 다시 센다.
동선이 실패해 시간표를 만들지 못한 날의 시간표는 사용권도 무료 횟수도 쓰지 않는다(판단은 여행 API가 한다).
서버가 꺼지는 등 서버 문제로 끊긴 실행은 세지 않고 늘 돌려준다(REFUND_INTERRUPTED_RUNS).

쓰기와 돌려주기는 모두 TripRepository가 실행을 만들거나 실패로 바꾸는 트랜잭션 안에서 부른다.
"""

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import Connection, Engine, text

from backend.rules import AI_CREDITS_DAILY, AI_CREDITS_ON_SIGNUP, AI_CREDITS_TIMEZONE_NAME, AI_FREE_RUNS_DAILY


class NoAiCredits(Exception):
    """남은 AI 사용권이 없어 실행을 만들지 않았다."""


@dataclass(frozen=True)
class AiCharge:
    # 사용권을 쓸 계정과 오늘(한국 시간) 날짜
    owner_id: UUID
    today: date


@dataclass(frozen=True)
class AiCreditStatus:
    # 오늘 남은 사용권과 무료 횟수
    balance: int
    free_left: int


def korea_today() -> date:
    """사용권을 채우고 무료 횟수를 다시 세는 기준 날짜(한국 시간)."""
    return datetime.now(ZoneInfo(AI_CREDITS_TIMEZONE_NAME)).date()


# 날짜가 바뀌었으면 채운 뒤의 남은 횟수
REFILLED_BALANCE = "case when refilled_on < :today then greatest(balance, :daily) else balance end"
# 오늘 쓴 무료 횟수. 날짜가 바뀌었으면 0
FREE_USED_TODAY = "case when refilled_on < :today then 0 else free_used end"

# 서버 문제로 끊긴 실행(앞선 CTE active의 trip_id·stage·days·charged)에 쓴 사용권과 무료 횟수를 여행 주인에게 모두 돌려준다.
# 사용권을 쓰지 않은 실행은 무료로 실패한 날만 다시 만들던 실행이다(세지 않는 계정은 이 횟수를 보지 않는다).
# 다만 시간표가 실패한 날이 없는 시간표 실행은 동선이 실패해 빠졌던 날만 만들던 것이라 무료 횟수도 쓰지 않았다
REFUND_INTERRUPTED_RUNS = """
    update public.ai_credits c
    set balance = c.balance + runs.charged, free_used = greatest(c.free_used - runs.free, 0)
    from (
        select
            t.owner_id,
            count(*) filter (where a.charged) as charged,
            count(*) filter (
                where not a.charged and (
                    a.stage <> 'schedule'
                    or exists (
                        select 1
                        from jsonb_array_elements(t.schedule->'failed_schedule_days') failure
                        where (failure->>'day')::int = any(a.days)
                    )
                )
            ) as free
        from active a
        join public.trips t on t.id = a.trip_id
        group by t.owner_id
    ) runs
    where c.user_id = runs.owner_id
"""


def credit_params(charge: AiCharge) -> dict[str, Any]:
    # 아래 쿼리들이 함께 쓰는 값
    return {
        "user_id": str(charge.owner_id),
        "today": charge.today,
        "signup": AI_CREDITS_ON_SIGNUP,
        "daily": AI_CREDITS_DAILY,
        "free_daily": AI_FREE_RUNS_DAILY,
    }


def use_ai_credit(conn: Connection, charge: AiCharge) -> None:
    """트랜잭션 안에서 사용권 1회를 쓴다. 처음이면 가입 횟수로 만들고, 날짜가 바뀌었으면 먼저 채운다.

    남은 횟수가 없으면 NoAiCredits를 올려 부른 쪽 트랜잭션을 되돌린다.
    계정 행을 잠근 채 확인하고 줄여서, 동시에 눌러도 남은 횟수보다 더 쓰지 않는다.
    """
    params = credit_params(charge)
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
            set balance = {REFILLED_BALANCE} - 1, free_used = {FREE_USED_TODAY}, refilled_on = :today
            where user_id = :user_id and {REFILLED_BALANCE} > 0
            returning balance
            """
        ),
        params,
    ).one_or_none()
    if used is None:
        raise NoAiCredits


def use_free_run(conn: Connection, charge: AiCharge) -> bool:
    """트랜잭션 안에서 오늘 무료 횟수 1번을 쓴다(실패한 날만 다시 만들기). 다 썼으면 아무것도 바꾸지 않고 False를 돌려준다."""
    return conn.execute(
        text(
            f"""
            update public.ai_credits
            set balance = {REFILLED_BALANCE}, free_used = {FREE_USED_TODAY} + 1, refilled_on = :today
            where user_id = :user_id and {FREE_USED_TODAY} < :free_daily
            """
        ),
        credit_params(charge),
    ).rowcount == 1


def refund_ai_credit(conn: Connection, charge: AiCharge) -> bool:
    """트랜잭션 안에서 실패로 끝난 실행에 쓴 사용권 1회를 돌려주고 오늘 무료 횟수 1번을 쓴다.

    무료 횟수를 다 썼으면 아무것도 바꾸지 않고 False를 돌려준다.
    날짜가 바뀐 뒤면 돌려준 다음에 채운다(어제 쓴 사용권을 돌려받아 하루 횟수보다 많아지지 않는다).
    """
    return conn.execute(
        text(
            f"""
            update public.ai_credits
            set balance = case when refilled_on < :today then greatest(balance + 1, :daily) else balance + 1 end,
                free_used = {FREE_USED_TODAY} + 1,
                refilled_on = :today
            where user_id = :user_id and {FREE_USED_TODAY} < :free_daily
            """
        ),
        credit_params(charge),
    ).rowcount == 1


class AiCreditRepository:
    def __init__(self, engine: Engine):
        self._engine = engine

    def status(self, owner_id: UUID, today: date) -> AiCreditStatus:
        """오늘 남은 사용권과 무료 횟수. 날짜가 바뀌었으면 채운 뒤의 횟수이고, 아직 쓴 적이 없으면 가입 횟수다. 저장하지는 않는다."""
        with self._engine.connect() as conn:
            row = conn.execute(
                text(
                    f"""
                    select {REFILLED_BALANCE} as balance, {FREE_USED_TODAY} as free_used
                    from public.ai_credits
                    where user_id = :user_id
                    """
                ),
                credit_params(AiCharge(owner_id, today)),
            ).one_or_none()

        if row is None:
            return AiCreditStatus(balance=AI_CREDITS_ON_SIGNUP, free_left=AI_FREE_RUNS_DAILY)
        return AiCreditStatus(balance=row.balance, free_left=AI_FREE_RUNS_DAILY - row.free_used)
