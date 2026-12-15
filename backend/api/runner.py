"""여행 실행기.

실행 기록 하나(단계 하나, 지정한 일차)를 서버 안의 작업 스레드에서 실행하고, 진행 상태와 단계 결과를 저장한다.
결과는 실행을 만들 때의 문서 revision이 그대로일 때만 저장한다.
동시에 실행하는 여행 수는 작업 스레드 수(설정 ai_max_concurrent_runs)로 제한하며, 나머지는 대기(queued) 상태로 차례를 기다린다.
서버가 꺼지면 대기·실행 중이던 실행은 이어서 실행할 수 없으므로, 서버를 시작할 때 실패로 바꿔 다시 시도하게 한다.
실행 기록을 저장하다 DB 오류가 나 작업 스레드가 끝나면 실행이 대기·실행 중으로 남으므로, 실행을 읽는 요청에서 실패로 바꾼다.
이 두 경우는 서버 문제라 쓴 AI 사용권을 늘 돌려주고, 실행하다 실패한 실행은 오늘 무료 횟수가 남아 있을 때만 돌려준다.
LangSmith에서 실행을 찾을 수 있도록 그래프 실행에 단계 이름과 여행·실행 ID를 붙인다.
"""

import logging
from concurrent.futures import Executor, Future
from uuid import UUID

from langchain_core.runnables import RunnableConfig

from backend.graphs.pipeline import run_stage
from backend.models.trip_document import RunStage, TripRun
from backend.repositories.ai_credits import korea_today
from backend.repositories.trips import TripRepository
from backend.services.container import Services

logger = logging.getLogger(__name__)

# 실행하는 동안 문서가 바뀌어 결과를 저장하지 않은 실행의 실패 이유
STALE_DOCUMENT_ERROR = "실행하는 동안 여행 문서가 바뀌어 결과를 저장하지 않았습니다."
# 서버가 꺼지면서 멈춘 실행의 실패 이유
INTERRUPTED_RUN_ERROR = "서버가 다시 시작되어 중단되었습니다."
# 실행 기록을 저장하지 못한 채 작업 스레드가 끝난 실행의 실패 이유
RUN_RECORD_ERROR = "서버 오류로 실행 상태를 저장하지 못해 중단되었습니다."

# LangSmith trace에 표시할 단계별 실행 이름
TRACE_NAMES: dict[RunStage, str] = {
    "places": "A 장소 계획",
    "routes": "B 동선 계획",
    "schedule": "C 시간표",
}


class TripRunner:
    def __init__(self, services: Services, trips: TripRepository, executor: Executor):
        self._services = services
        self._trips = trips
        self._executor = executor
        # 작업 스레드가 오류로 끝난 실행 ID. 드물게 생겨 지우지 않고 둔다(서버를 다시 시작하면 비워지고,
        # 그때 남은 실행은 서버 시작 때 정리한다)
        self._errored_run_ids: set[UUID] = set()

    def fail_interrupted_runs(self) -> int:
        """서버가 꺼지면서 멈춘 대기·실행 중 실행을 실패로 바꾸고 그 수를 돌려준다. 서버를 시작할 때 부른다."""
        return self._trips.fail_active_runs(INTERRUPTED_RUN_ERROR)

    def fail_if_orphaned(self, run: TripRun | None) -> TripRun | None:
        """작업 스레드가 오류로 끝났는데 대기·실행 중으로 남은 실행이면 실패로 바꿔 돌려준다. 그 밖에는 받은 실행을 그대로 돌려준다.

        실행을 읽는 요청마다 부른다. 남은 실행을 그대로 두면 화면은 계속 진행 중으로 보이고 편집·확정·다시 시도도 막힌다.
        실행기가 모르는 실행이 아니라 오류로 끝났다고 아는 실행만 바꾸므로, 막 만들어 아직 작업 스레드에 넘기기 전인 실행은 건드리지 않는다.
        """
        if run is None or run.status not in ("queued", "running") or run.id not in self._errored_run_ids:
            return run
        # 이미 끝난 실행이면(다른 요청이 먼저 바꾼 경우 등) 지금 기록을 다시 읽는다
        return self._trips.fail_run_if_active(run.id, RUN_RECORD_ERROR) or self._trips.get_run(run.trip_id, run.id)

    def submit(self, run: TripRun) -> None:
        future = self._executor.submit(self._run, run)
        future.add_done_callback(lambda done: self._record_unexpected_error(run.id, done))

    # 실행 기록 저장까지 실패하면 작업 스레드 안의 오류가 사라지므로 로그로 남기고,
    # 실행이 대기·실행 중으로 남았을 수 있어 실행을 읽는 요청이 정리하도록 기억한다
    def _record_unexpected_error(self, run_id: UUID, future: Future) -> None:
        # 서버 종료로 취소된 대기 실행
        if future.cancelled():
            return

        error = future.exception()
        if error is not None:
            logger.error("[여행 실행 기록 실패] run=%s", run_id, exc_info=error)
            self._errored_run_ids.add(run_id)

    def _run(self, run: TripRun) -> None:
        self._trips.start_run(run.id)
        document = self._trips.get_trip(run.trip_id)
        # LangSmith의 run ID와 헷갈리지 않도록 실행 기록 ID는 trip_run_id로 붙인다
        config: RunnableConfig = {
            "run_name": TRACE_NAMES[run.stage],
            "metadata": {"trip_id": str(run.trip_id), "trip_run_id": str(run.id), "days": run.days},
        }

        try:
            outcome = run_stage(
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
            self._trips.fail_run(run.id, str(error), korea_today())
            return

        if not self._trips.save_run_result(run, outcome.result, outcome.places):
            logger.warning("[실행 결과 저장 안 함] 문서 revision이 바뀜 trip=%s run=%s", run.trip_id, run.id)
            self._trips.fail_run(run.id, STALE_DOCUMENT_ERROR, korea_today())
