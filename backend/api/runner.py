"""여행 생성 실행기.

여행 하나의 A → B → C 실행을 서버 안의 작업 스레드에서 처리하고, 진행 상태와 단계 결과를 저장한다.
동시에 실행하는 여행 수는 작업 스레드 수로 제한하며, 나머지는 대기(queued) 상태로 차례를 기다린다.
"""

import logging
from concurrent.futures import Executor, Future
from typing import Any
from uuid import UUID

from backend.graphs.pipeline import run_all_stages
from backend.models.trip_document import RunStage
from backend.models.trip_input import TravelPlanningInput
from backend.repositories.trips import TripRepository
from backend.services.container import Services

logger = logging.getLogger(__name__)


class RunProgressReporter:
    """파이프라인의 진행 보고를 실행 기록(trip_runs)과 여행 문서(trips)에 저장한다."""

    def __init__(self, trips: TripRepository, trip_id: UUID, run_id: UUID):
        self._trips = trips
        self._trip_id = trip_id
        self._run_id = run_id

    def stage_started(self, stage: RunStage, total_days: int | None) -> None:
        # A는 일차 수가 없고, B·C는 0일차부터 센다
        done_days = None if total_days is None else 0
        self._trips.update_run_progress(self._run_id, stage, done_days, total_days)

    def day_finished(self, stage: RunStage, done_days: int, total_days: int) -> None:
        self._trips.update_run_progress(self._run_id, stage, done_days, total_days)

    def stage_finished(self, stage: RunStage, result: dict[str, Any]) -> None:
        self._trips.save_stage_result(self._trip_id, stage, result)


# 실행 기록 저장까지 실패하면 작업 스레드 안의 오류가 사라지므로 로그로 남긴다
def log_unexpected_error(future: Future) -> None:
    # 서버 종료로 취소된 대기 실행
    if future.cancelled():
        return

    error = future.exception()
    if error is not None:
        logger.error("[여행 실행 기록 실패]", exc_info=error)


class TripRunner:
    def __init__(self, services: Services, trips: TripRepository, executor: Executor):
        self._services = services
        self._trips = trips
        self._executor = executor

    def submit(self, trip_id: UUID, run_id: UUID, trip_input: TravelPlanningInput) -> None:
        future = self._executor.submit(self._run, trip_id, run_id, trip_input)
        future.add_done_callback(log_unexpected_error)

    def _run(self, trip_id: UUID, run_id: UUID, trip_input: TravelPlanningInput) -> None:
        self._trips.start_run(run_id)

        try:
            run_all_stages(
                trip_input,
                self._services,
                RunProgressReporter(self._trips, trip_id, run_id),
            )

        # 외부 서비스 실패나 재질문 후에도 통과하지 못한 A 단계 응답. 문서는 마지막으로 끝난 단계까지 남고,
        # 새 실행으로 다시 시도할 수 있다. B·C의 날짜별 실패는 그래프 안에서 그날만 실패로 남는다
        except Exception as error:
            logger.exception("[여행 실행 실패] trip=%s run=%s", trip_id, run_id)
            self._trips.finish_run(run_id, "failed", str(error))
            return

        self._trips.finish_run(run_id, "succeeded", None)
