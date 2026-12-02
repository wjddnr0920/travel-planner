import { STAGES, STAGE_TEXT } from "../../lib/tripStages";
import type { TripRun } from "../../types";

interface RunProgressProps {
  run: TripRun;
  pollError: string | null;
}

// 실행 중인 단계와 B·C의 진행 일차
export function RunProgress({ run, pollError }: RunProgressProps) {
  const activeIndex = STAGES.indexOf(run.stage);

  return (
    <section className="trip-progress">
      <p className="trip-progress-title">
        {run.status === "queued" ? "앞선 여행이 끝나기를 기다리고 있어요" : STAGE_TEXT[run.stage].running}
      </p>
      <ol className="trip-progress-steps">
        {STAGES.map((stage, index) => (
          <li
            key={stage}
            className={`trip-progress-step ${index < activeIndex ? "is-done" : ""} ${index === activeIndex ? "is-active" : ""}`.trim()}
          >
            <span className="trip-progress-step-label">{STAGE_TEXT[stage].step}</span>
            {index === activeIndex && run.total_days ? (
              <span className="trip-progress-days">
                {run.done_days}/{run.total_days}일
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      <p className="trip-progress-help">몇 분 걸릴 수 있어요. 이 페이지 주소로 나중에 다시 확인할 수 있어요.</p>
      {pollError ? <p className="trip-progress-error">{pollError}</p> : null}
    </section>
  );
}

interface RunFailureProps {
  run: TripRun;
  pending: boolean;
  onRetry: () => void;
}

// 실패한 실행의 이유와 다시 시도
export function RunFailure({ run, pending, onRetry }: RunFailureProps) {
  return (
    <section className="trip-failure">
      <p className="trip-failure-title">{STAGE_TEXT[run.stage].failed}</p>
      <p className="trip-progress-help">같은 조건으로 다시 시도할 수 있어요.</p>
      {run.error ? (
        <details className="trip-failure-detail">
          <summary>자세한 이유</summary>
          <p>{run.error}</p>
        </details>
      ) : null}
      <button type="button" className="trip-primary-button" disabled={pending} onClick={onRetry}>
        다시 시도
      </button>
    </section>
  );
}
