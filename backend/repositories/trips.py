"""여행 문서와 실행 기록 저장·조회(trips, trip_runs)와 여행의 찜한 식당(trip_saved_restaurants).

여행에는 만든 계정(주인)이 있다. API는 주인이 맞는지 확인하고 여행을 읽고 쓰며, 내 여행 목록과 지우기도 주인 기준이다.
문서의 입력과 A·B·C 결과는 JSON으로 다룬다. 그래프 결과를 JSON으로 바꾸는 일은 실행 코드가 한다.
실행 만들기·편집 저장·단계 넘기기·실행 결과 저장은 문서 revision이 기대한 값 그대로일 때만 한다.
요청이 겹쳐도 확인과 쓰기가 SQL 한 문장 안에서 일어나게 하고, 여행당 대기·실행 중인 실행 하나는 DB 인덱스가 보장한다.
AI 실행을 만들 때는 같은 트랜잭션에서 주인의 AI 사용권을 쓰고(남은 횟수가 없으면 만들지 않는다),
실패로 바꿀 때 돌려준다. 실패 때문에 사용권 없이 넘어가는 횟수에는 하루 상한이 있다(규칙은 ai_credits 저장소).
"""

import json
from datetime import date
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError

from backend.models.trip_document import RunStage, TripDocument, TripRun
from backend.repositories.ai_credits import (
    REFUND_INTERRUPTED_RUNS,
    AiCharge,
    refund_ai_credit,
    use_ai_credit,
    use_free_run,
)

TRIP_COLUMNS = "id, mode, stage, revision, input, places, routes, schedule, created_at, updated_at"
RUN_COLUMNS = (
    "id, trip_id, status, stage, days, done_days, total_days, error, base_revision, charged, "
    "created_at, started_at, finished_at"
)


class TripRepository:
    def __init__(self, engine: Engine):
        self._engine = engine

    def create_trip_with_run(
        self,
        mode: Literal["ai", "manual"],
        trip_input: dict[str, Any],
        owner_id: UUID,
        charge: AiCharge | None,
    ) -> tuple[TripDocument, TripRun]:
        """여행 문서와 첫 실행(A 장소 계획, 대기)을 한 트랜잭션으로 만든다.

        charge가 있으면 같은 트랜잭션에서 사용권 1회를 쓰고, 남은 횟수가 없으면 NoAiCredits로 아무것도 만들지 않는다.
        charge가 없으면(제한 없는 계정) 세지 않는다.
        """
        with self._engine.begin() as conn:
            if charge is not None:
                use_ai_credit(conn, charge)

            trip = conn.execute(
                text(
                    f"""
                    insert into public.trips (mode, input, owner_id)
                    values (:mode, cast(:input as jsonb), :owner_id)
                    returning {TRIP_COLUMNS}
                    """
                ),
                {"mode": mode, "input": json.dumps(trip_input, ensure_ascii=False), "owner_id": str(owner_id)},
            ).mappings().one()

            run = conn.execute(
                text(
                    f"""
                    insert into public.trip_runs (trip_id, stage, base_revision, charged)
                    values (:trip_id, 'places', :base_revision, :charged)
                    returning {RUN_COLUMNS}
                    """
                ),
                {"trip_id": trip["id"], "base_revision": trip["revision"], "charged": charge is not None},
            ).mappings().one()

        return TripDocument(**trip), TripRun(**run)

    def create_manual_trip(self, trip_input: dict[str, Any], places: dict[str, Any], owner_id: UUID) -> TripDocument:
        """직접 일정 만들기의 여행 문서를 장소 단계로 만든다. 실행할 단계가 없어 실행 기록은 만들지 않는다."""
        with self._engine.begin() as conn:
            row = conn.execute(
                text(
                    f"""
                    insert into public.trips (mode, stage, input, places, owner_id)
                    values ('manual', 'places', cast(:input as jsonb), cast(:places as jsonb), :owner_id)
                    returning {TRIP_COLUMNS}
                    """
                ),
                {
                    "input": json.dumps(trip_input, ensure_ascii=False),
                    "places": json.dumps(places, ensure_ascii=False),
                    "owner_id": str(owner_id),
                },
            ).mappings().one()

        return TripDocument(**row)

    def get_trip(self, trip_id: UUID) -> TripDocument | None:
        """실행기가 실행할 여행 문서를 읽는다. 주인은 보지 않는다(API는 get_owned_trip을 쓴다)."""
        with self._engine.connect() as conn:
            row = conn.execute(
                text(f"select {TRIP_COLUMNS} from public.trips where id = :trip_id"),
                {"trip_id": str(trip_id)},
            ).mappings().one_or_none()

        return TripDocument(**row) if row else None

    def get_owned_trip(self, trip_id: UUID, owner_id: UUID) -> TripDocument | None:
        """주인이 맞을 때만 여행 문서를 읽는다. 없는 여행과 남의 여행은 똑같이 None이다."""
        with self._engine.connect() as conn:
            row = conn.execute(
                text(f"select {TRIP_COLUMNS} from public.trips where id = :trip_id and owner_id = :owner_id"),
                {"trip_id": str(trip_id), "owner_id": str(owner_id)},
            ).mappings().one_or_none()

        return TripDocument(**row) if row else None

    def owns_trip(self, trip_id: UUID, owner_id: UUID) -> bool:
        """문서를 읽지 않고 주인인지만 본다(진행 조회·찜처럼 문서가 필요 없는 요청). 없는 여행이면 False다."""
        with self._engine.connect() as conn:
            return conn.execute(
                text("select exists (select 1 from public.trips where id = :trip_id and owner_id = :owner_id)"),
                {"trip_id": str(trip_id), "owner_id": str(owner_id)},
            ).scalar_one()

    def list_owned_trips(
        self,
        owner_id: UUID,
        offset: int,
        limit: int,
    ) -> tuple[list[tuple[TripDocument, TripRun | None]], int]:
        """내 여행: 최근에 고친 순으로 offset부터 limit개를 여행마다 가장 최근 실행과 함께 읽고, 주인의 여행 수도 돌려준다.

        실행 기록이 없는 여행(직접 일정)은 실행이 None이다.
        """
        with self._engine.connect() as conn:
            total = conn.execute(
                text("select count(*) from public.trips where owner_id = :owner_id"),
                {"owner_id": str(owner_id)},
            ).scalar_one()
            trips = [
                TripDocument(**row)
                for row in conn.execute(
                    text(
                        f"""
                        select {TRIP_COLUMNS}
                        from public.trips
                        where owner_id = :owner_id
                        order by updated_at desc, id
                        limit :limit offset :offset
                        """
                    ),
                    {"owner_id": str(owner_id), "limit": limit, "offset": offset},
                ).mappings()
            ]
            runs = {
                run.trip_id: run
                for run in (
                    TripRun(**row)
                    for row in conn.execute(
                        text(
                            f"""
                            select distinct on (trip_id) {RUN_COLUMNS}
                            from public.trip_runs
                            where trip_id = any(cast(:trip_ids as uuid[]))
                            order by trip_id, created_at desc
                            """
                        ),
                        {"trip_ids": [str(trip.id) for trip in trips]},
                    ).mappings()
                )
            }

        return [(trip, runs.get(trip.id)) for trip in trips], total

    def delete_trip(self, trip_id: UUID, owner_id: UUID) -> bool:
        """주인의 여행을 지운다. 찜한 식당과 실행 기록은 여행과 함께 지워진다.

        대기·실행 중인 실행이 있으면(확인한 뒤 다른 요청이 실행을 시작한 경우) 지우지 않고 False를 돌려준다.
        """
        with self._engine.begin() as conn:
            row = conn.execute(
                text(
                    """
                    delete from public.trips t
                    where t.id = :trip_id and t.owner_id = :owner_id
                      and not exists (
                        select 1 from public.trip_runs r
                        where r.trip_id = t.id and r.status in ('queued', 'running')
                      )
                    returning t.id
                    """
                ),
                {"trip_id": str(trip_id), "owner_id": str(owner_id)},
            ).one_or_none()

        return row is not None

    def get_latest_run(self, trip_id: UUID) -> TripRun | None:
        """새로고침 때 화면이 아는 여행 ID로 가장 최근 실행을 찾는다."""
        with self._engine.connect() as conn:
            row = conn.execute(
                text(
                    f"""
                    select {RUN_COLUMNS}
                    from public.trip_runs
                    where trip_id = :trip_id
                    order by created_at desc
                    limit 1
                    """
                ),
                {"trip_id": str(trip_id)},
            ).mappings().one_or_none()

        return TripRun(**row) if row else None

    def get_run(self, trip_id: UUID, run_id: UUID) -> TripRun | None:
        """여행 ID까지 함께 확인해 다른 여행의 실행은 찾지 않는다."""
        with self._engine.connect() as conn:
            row = conn.execute(
                text(
                    f"""
                    select {RUN_COLUMNS}
                    from public.trip_runs
                    where id = :run_id and trip_id = :trip_id
                    """
                ),
                {"run_id": str(run_id), "trip_id": str(trip_id)},
            ).mappings().one_or_none()

        return TripRun(**row) if row else None

    def create_run(
        self,
        trip_id: UUID,
        stage: RunStage,
        days: list[int] | None,
        base_revision: int,
        charge: AiCharge | None,
        failed_days_only: bool = False,
    ) -> TripRun | None:
        """문서 revision이 base_revision 그대로일 때만 대기 실행을 만든다.

        revision이 바뀌었거나 같은 여행에 대기·실행 중인 실행이 이미 있으면 만들지 않고 None을 돌려준다.
        charge가 있으면 실행을 만든 트랜잭션에서 사용권 1회를 쓰고, 남은 횟수가 없으면 NoAiCredits로 실행을 만들지 않는다.
        실패한 날만 다시 만드는 실행(failed_days_only)은 오늘 무료 횟수가 남아 있으면 사용권 대신 무료 1번을 쓴다.
        charge가 없으면(제한 없는 계정, 동선이 실패해 빠졌던 날의 시간표) 세지 않는다.
        """
        try:
            with self._engine.begin() as conn:
                row = conn.execute(
                    text(
                        f"""
                        insert into public.trip_runs (trip_id, stage, days, base_revision, charged)
                        select id, :stage, cast(:days as integer[]), revision, :charged
                        from public.trips
                        where id = :trip_id and revision = :base_revision
                        returning {RUN_COLUMNS}
                        """
                    ),
                    {
                        "trip_id": str(trip_id),
                        "stage": stage,
                        "days": days,
                        "base_revision": base_revision,
                        "charged": charge is not None,
                    },
                ).mappings().one_or_none()
                if row is not None and charge is not None:
                    if failed_days_only and use_free_run(conn, charge):
                        row = conn.execute(
                            text(f"update public.trip_runs set charged = false where id = :run_id returning {RUN_COLUMNS}"),
                            {"run_id": str(row["id"])},
                        ).mappings().one()
                    else:
                        use_ai_credit(conn, charge)

        # 여행당 실행 하나 인덱스에 걸림(확정·다시 시도가 동시에 들어온 경우)
        except IntegrityError:
            return None

        return TripRun(**row) if row else None

    def save_edit(
        self,
        trip_id: UUID,
        stage: Literal["places", "routes"],
        result: dict[str, Any],
        revision: int,
        trip_input: dict[str, Any] | None = None,
        clear_later_results: bool = False,
    ) -> TripDocument | None:
        """편집한 단계 결과를 저장하고 문서 단계를 그 단계로 바꾼다. 뒤 단계 결과는 남긴다.

        trip_input을 주면 여행 입력도 함께 바꾼다(직접 일정에서 날짜·AI 설정을 정하거나 바꾼 경우).
        clear_later_results면 장소 저장과 함께 동선·시간표를 지운다(동선이 있는 직접 일정의 날짜를 바꾼 경우).
        문서 revision이 화면의 revision과 다르거나 대기·실행 중인 실행이 있으면 저장하지 않고 None을 돌려준다.
        """
        clear_sql = "routes = null, schedule = null," if clear_later_results else ""
        with self._engine.begin() as conn:
            row = conn.execute(
                text(
                    f"""
                    update public.trips
                    set {stage} = cast(:result as jsonb),
                        input = coalesce(cast(:input as jsonb), input),
                        {clear_sql}
                        stage = :stage,
                        revision = revision + 1,
                        updated_at = now()
                    where id = :trip_id
                      and revision = :revision
                      and not exists (
                          select 1
                          from public.trip_runs
                          where trip_id = :trip_id and status in ('queued', 'running')
                      )
                    returning {TRIP_COLUMNS}
                    """
                ),
                {
                    "trip_id": str(trip_id),
                    "stage": stage,
                    "revision": revision,
                    "result": json.dumps(result, ensure_ascii=False),
                    "input": None if trip_input is None else json.dumps(trip_input, ensure_ascii=False),
                },
            ).mappings().one_or_none()

        return TripDocument(**row) if row else None

    def advance_stage(self, trip_id: UUID, stage: RunStage, revision: int) -> TripDocument | None:
        """실행 없이 문서 단계만 바꾼다. 단계를 다시 확정했는데 바뀐 날이 없어 다음 단계 결과를 그대로 쓸 때 쓴다.

        문서 revision이 화면의 revision과 다르거나 대기·실행 중인 실행이 있으면 바꾸지 않고 None을 돌려준다.
        """
        with self._engine.begin() as conn:
            row = conn.execute(
                text(
                    f"""
                    update public.trips
                    set stage = :stage,
                        revision = revision + 1,
                        updated_at = now()
                    where id = :trip_id
                      and revision = :revision
                      and not exists (
                          select 1
                          from public.trip_runs
                          where trip_id = :trip_id and status in ('queued', 'running')
                      )
                    returning {TRIP_COLUMNS}
                    """
                ),
                {"trip_id": str(trip_id), "stage": stage, "revision": revision},
            ).mappings().one_or_none()

        return TripDocument(**row) if row else None

    def start_run(self, run_id: UUID) -> None:
        with self._engine.begin() as conn:
            conn.execute(
                text(
                    """
                    update public.trip_runs
                    set status = 'running', started_at = now()
                    where id = :run_id
                    """
                ),
                {"run_id": str(run_id)},
            )

    def update_run_progress(self, run_id: UUID, done_days: int, total_days: int) -> None:
        """B·C에서 끝난 일차 수와 이번 실행이 계산하는 일차 수를 갱신한다."""
        with self._engine.begin() as conn:
            conn.execute(
                text(
                    """
                    update public.trip_runs
                    set done_days = :done_days, total_days = :total_days
                    where id = :run_id
                    """
                ),
                {"run_id": str(run_id), "done_days": done_days, "total_days": total_days},
            )

    def save_run_result(self, run: TripRun, result: dict[str, Any], places: dict[str, Any] | None = None) -> bool:
        """단계 결과를 같은 이름의 칼럼에 저장하고 실행을 완료로 끝낸다(한 트랜잭션).

        문서 단계를 실행한 단계로 바꾸고 revision을 올린다. 동선 단계가 빈 활동을 채웠으면 장소 문서도 함께 바꾼다.
        실행을 만든 뒤 문서 revision이 바뀌었으면 아무것도 바꾸지 않고 False를 돌려준다.
        """
        params = {
            "trip_id": str(run.trip_id),
            "stage": run.stage,
            "base_revision": run.base_revision,
            "result": json.dumps(result, ensure_ascii=False),
        }
        places_update = ""
        if places is not None:
            places_update = "places = cast(:places as jsonb),"
            params["places"] = json.dumps(places, ensure_ascii=False)

        with self._engine.begin() as conn:
            saved = conn.execute(
                text(
                    f"""
                    update public.trips
                    set {run.stage} = cast(:result as jsonb),
                        {places_update}
                        stage = :stage,
                        revision = revision + 1,
                        updated_at = now()
                    where id = :trip_id and revision = :base_revision
                    """
                ),
                params,
            ).rowcount == 1

            if not saved:
                return False

            conn.execute(
                text(
                    """
                    update public.trip_runs
                    set status = 'succeeded', finished_at = now()
                    where id = :run_id
                    """
                ),
                {"run_id": str(run.id)},
            )

        return True

    def fail_run(self, run_id: UUID, error: str, today: date) -> None:
        """실행하다 실패한 실행을 실패로 끝낸다.

        사용권을 쓴 실행이면 오늘(한국 시간) 무료 횟수가 남아 있을 때만 돌려주고, 돌려줬으면 사용권을 쓰지 않은 실행으로 바꾼다.
        """
        with self._engine.begin() as conn:
            failed = conn.execute(
                text(
                    """
                    update public.trip_runs r
                    set status = 'failed', error = :error, finished_at = now()
                    from public.trips t
                    where r.id = :run_id and r.status in ('queued', 'running') and t.id = r.trip_id
                    returning r.charged, t.owner_id
                    """
                ),
                {"run_id": str(run_id), "error": error},
            ).one_or_none()

            if failed is not None and failed.charged and refund_ai_credit(conn, AiCharge(failed.owner_id, today)):
                conn.execute(
                    text("update public.trip_runs set charged = false where id = :run_id"),
                    {"run_id": str(run_id)},
                )

    def fail_run_if_active(self, run_id: UUID, error: str) -> TripRun | None:
        """서버 문제로 끊겨 대기·실행 중으로 남은 실행이면 실패로 끝내고(_fail_interrupted) 바뀐 실행을 돌려준다.

        이미 끝난 실행은 바꾸지 않고 None을 돌려준다.
        """
        return next(iter(self._fail_interrupted(error, run_id)), None)

    def fail_active_runs(self, error: str) -> int:
        """서버가 꺼지면서 끊긴 대기·실행 중 실행을 모두 실패로 끝내고(_fail_interrupted) 그 수를 돌려준다. 서버를 시작할 때 쓴다."""
        return len(self._fail_interrupted(error, None))

    def _fail_interrupted(self, error: str, run_id: UUID | None) -> list[TripRun]:
        """서버 문제로 끊긴 대기·실행 중 실행(run_id를 주면 그 실행만)을 실패로 끝내고 바뀐 실행을 돌려준다.

        사용자가 일으킨 실패가 아니므로 쓴 사용권과 무료 횟수를 늘 돌려주고, 사용권을 쓰지 않은 실행으로 바꾼다.
        """
        with self._engine.begin() as conn:
            rows = conn.execute(
                text(
                    f"""
                    with active as (
                        select id, trip_id, stage, days, charged
                        from public.trip_runs
                        where status in ('queued', 'running') and id = coalesce(cast(:run_id as uuid), id)
                        for update
                    ),
                    refunded as ({REFUND_INTERRUPTED_RUNS} returning 1)
                    update public.trip_runs
                    set status = 'failed', error = :error, finished_at = now(), charged = false
                    where id in (select id from active)
                    returning {RUN_COLUMNS}
                    """
                ),
                {"run_id": None if run_id is None else str(run_id), "error": error},
            ).mappings().all()

        return [TripRun(**row) for row in rows]

    def list_saved_restaurants(self, trip_id: UUID) -> list[str]:
        """여행에 찜한 DB 식당 ID를 찜한 순서로 읽는다."""
        with self._engine.connect() as conn:
            rows = conn.execute(
                text(
                    """
                    select restaurant_id::text from public.trip_saved_restaurants
                    where trip_id = :trip_id
                    order by created_at, restaurant_id
                    """
                ),
                {"trip_id": str(trip_id)},
            ).scalars().all()

        return list(rows)

    def save_restaurant(self, trip_id: UUID, restaurant_id: int) -> None:
        """식당을 찜한다. 이미 찜했으면 처음 찜한 시각 그대로 둔다. 여행 문서와 따로라 revision·실행과 상관없다."""
        with self._engine.begin() as conn:
            conn.execute(
                text(
                    """
                    insert into public.trip_saved_restaurants (trip_id, restaurant_id)
                    values (:trip_id, :restaurant_id)
                    on conflict do nothing
                    """
                ),
                {"trip_id": str(trip_id), "restaurant_id": restaurant_id},
            )

    def unsave_restaurant(self, trip_id: UUID, restaurant_id: int) -> None:
        """찜을 해제한다. 찜하지 않은 식당이면 아무것도 하지 않는다."""
        with self._engine.begin() as conn:
            conn.execute(
                text("delete from public.trip_saved_restaurants where trip_id = :trip_id and restaurant_id = :restaurant_id"),
                {"trip_id": str(trip_id), "restaurant_id": restaurant_id},
            )
