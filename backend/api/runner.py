"""여행 실행기.

실행 기록 하나(단계 하나, 지정한 일차)를 서버 안의 작업 스레드에서 실행하고, 진행 상태와 단계 결과를 저장한다.
결과는 실행을 만들 때의 문서 revision이 그대로일 때만 저장한다.
동시에 실행하는 여행 수는 작업 스레드 수로 제한하며, 나머지는 대기(queued) 상태로 차례를 기다린다.
서버가 꺼지면 대기·실행 중이던 실행은 이어서 실행할 수 없으므로, 서버를 시작할 때 실패로 바꿔 다시 시도하게 한다.
LangSmith에서 실행을 찾을 수 있도록 그래프 실행에 단계 이름과 여행·실행 ID를 붙인다.
"""

import logging
from concurrent.futures import Executor, Future

from langchain_core.runnables import RunnableConfig

from backend.graphs.pipeline import run_stage
from backend.models.trip_document import RunStage, TripRun
from backend.repositories.trips import TripRepository
from backend.services.container import Services

logger = logging.getLogger(__name__)

# 실행하는 동안 문서가 바뀌어 결과를 저장하지 않은 실행의 실패 이유
STALE_DOCUMENT_ERROR = "실행하는 동안 여행 문서가 바뀌어 결과를 저장하지 않았습니다."
# 서버가 꺼지면서 멈춘 실행의 실패 이유
INTERRUPTED_RUN_ERROR = "서버가 다시 시작되어 중단되었습니다."

# LangSmith trace에 표시할 단계별 실행 이름
TRACE_NAMES: dict[RunStage, str] = {
    "places": "A 장소 계획",
    "routes": "B 동선 계획",
    "schedule": "C 시간표",
}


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

    def fail_interrupted_runs(self) -> int:
        """서버가 꺼지면서 멈춘 대기·실행 중 실행을 실패로 바꾸고 그 수를 돌려준다. 서버를 시작할 때 부른다."""
        return self._trips.fail_active_runs(INTERRUPTED_RUN_ERROR)

    def submit(self, run: TripRun) -> None:
        future = self._executor.submit(self._run, run)
        future.add_done_callback(log_unexpected_error)

    def _run(self, run: TripRun) -> None:
        self._trips.start_run(run.id)
        document = self._trips.get_trip(run.trip_id)
        # LangSmith의 run ID와 헷갈리지 않도록 실행 기록 ID는 trip_run_id로 붙인다
        config: RunnableConfig = {
            "run_name": TRACE_NAMES[run.stage],
            "metadata": {"trip_id": str(run.trip_id), "trip_run_id": str(run.id), "days": run.days},
        }

        try:
            result = run_stage(
                run.stage,
                document,
                run.days,
                self._services,
                lambda done_days, total_days: self._trips.update_run_progress(run.id, done_days, total_days),
                config,
            )

        # 외부 서비스 실패나 재질문 후에도 통과하지 못한 A 단계 응답. 문서는 바뀌지 않고,
        # 새 실행으로 다시 시도할 수 있다. B·C의 날짜별 실패는 그래프 안에서 그날만 실패로 남는다
        except Exception as error:
            logger.exception("[여행 실행 실패] trip=%s run=%s stage=%s", run.trip_id, run.id, run.stage)
            self._trips.fail_run(run.id, str(error))
            return

        if not self._trips.save_run_result(run, result):
            logger.warning("[실행 결과 저장 안 함] 문서 revision이 바뀜 trip=%s run=%s", run.trip_id, run.id)
            self._trips.fail_run(run.id, STALE_DOCUMENT_ERROR)
