import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { STAGES, STAGE_TEXT } from "../../lib/tripStages";
import type { TripRun } from "../../types";

// index.html의 탭 제목(서비스 이름). 실행 중에는 앞에 진행 상태를 붙이고, 끝나면 되돌린다
const BASE_TITLE = document.title;

// 실행을 요청한 뒤로 지난 시간. 1분이 안 되면 초만 보여 준다
function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes}분 ${seconds % 60}초째` : `${seconds}초째`;
}

// since(실행 요청 시각)부터 지난 초. 1초마다 다시 센다
function useElapsedSeconds(since: string): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  // 컴퓨터 시계가 서버보다 늦으면 음수가 나와서 0에서 멈춘다
  return Math.max(0, Math.floor((now - Date.parse(since)) / 1000));
}

interface RunProgressProps {
  run: TripRun;
  pollError: string | null;
}

// 실행 중인 단계와 B·C의 진행 일차, 지난 시간. 다른 탭을 보는 동안에도 알 수 있게 탭 제목에도 붙인다
export function RunProgress({ run, pollError }: RunProgressProps) {
  const activeIndex = STAGES.indexOf(run.stage);
  // 앞선 여행을 기다리다 시작해도 이어서 세도록 요청 시각부터 센다
  const elapsedSeconds = useElapsedSeconds(run.created_at);
  const days = run.total_days ? `${run.done_days}/${run.total_days}일` : null;
  const tabTitle = run.status === "queued" ? "기다리는 중" : `${STAGE_TEXT[run.stage].doing}${days ? ` (${days})` : ""}`;

  useEffect(() => {
    document.title = `${tabTitle} · ${BASE_TITLE}`;
    return () => {
      document.title = BASE_TITLE;
    };
  }, [tabTitle]);

  return (
    <section className="trip-progress">
      <div className="trip-progress-head">
        <p className="trip-progress-title">
          {run.status === "queued" ? "앞선 여행이 끝나기를 기다리고 있어요" : STAGE_TEXT[run.stage].running}
        </p>
        <span className="trip-progress-elapsed">{formatElapsed(elapsedSeconds)}</span>
      </div>
      <ol className="trip-progress-steps">
        {STAGES.map((stage, index) => (
          <li
            key={stage}
            className={`trip-progress-step ${index < activeIndex ? "is-done" : ""} ${index === activeIndex ? "is-active" : ""}`.trim()}
          >
            <span className="trip-progress-step-label">
              {index < activeIndex ? (
                <Check className="trip-progress-step-icon is-done" strokeWidth={3} aria-hidden="true" />
              ) : (
                <span
                  className={`trip-progress-step-icon ${index === activeIndex ? "is-spinner" : "is-pending"}`}
                  aria-hidden="true"
                />
              )}
              {STAGE_TEXT[stage].step}
            </span>
            {index === activeIndex && days ? <span className="trip-progress-days">{days}</span> : null}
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
