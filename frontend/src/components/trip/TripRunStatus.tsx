import { useEffect, useState } from "react";
import { ArrowLeft, Check, Utensils } from "lucide-react";
import { AI_CREDITS_EMPTY_NOTICE } from "../../lib/aiCredits";
import { STAGES, STAGE_TEXT } from "../../lib/tripStages";
import type { RunStage, TripRun } from "../../types";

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

// 실행 중인 단계와 B·C의 진행 일차(예: "동선 계획 중 (2/3일)"). 탭 제목과 둘러보기의 위 줄에 쓴다
function runDoingText(run: TripRun): string {
  if (run.status === "queued") {
    return "기다리는 중";
  }
  return `${STAGE_TEXT[run.stage].doing}${run.total_days ? ` (${run.done_days}/${run.total_days}일)` : ""}`;
}

interface RunProgressProps {
  run: TripRun;
  pollError: string | null;
  // 기다리는 동안 여행 지역의 식당 둘러보기를 연다. 식당이 없는 지역이면 없다
  browse?: { prefecture: string; onOpen: () => void };
}

// 실행 중인 단계와 B·C의 진행 일차, 지난 시간. 기다리는 동안 그 지역 식당을 둘러보는 단추를 맨 아래에 둔다.
// 다른 탭을 보는 동안에도 알 수 있게 탭 제목 앞에 진행 상태를 붙인다(식당을 둘러보는 동안에도 이 카드는 숨겨진 채 남는다)
export function RunProgress({ run, pollError, browse }: RunProgressProps) {
  const activeIndex = STAGES.indexOf(run.stage);
  // 앞선 여행을 기다리다 시작해도 이어서 세도록 요청 시각부터 센다
  const elapsedSeconds = useElapsedSeconds(run.created_at);
  const days = run.total_days ? `${run.done_days}/${run.total_days}일` : null;
  const tabTitle = runDoingText(run);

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
      {browse ? (
        <div className="trip-progress-browse">
          <p>기다리는 동안 {browse.prefecture} 식당을 둘러보고, 마음에 드는 곳을 찜해 둘 수 있어요.</p>
          <button type="button" className="trip-secondary-button" onClick={browse.onOpen}>
            <Utensils aria-hidden="true" />
            식당 둘러보기
          </button>
        </div>
      ) : null}
    </section>
  );
}

interface RunFailureProps {
  run: TripRun;
  pending: boolean;
  // AI 플래닝 횟수를 다 써서 다시 시도할 수 없는지(횟수를 쓴 실행이 실패했을 때만. 실패한 날만 다시 만든 실행은 횟수를 쓰지 않는다)
  retryLocked: boolean;
  onRetry: () => void;
}

// 실패한 실행의 이유와 다시 시도
export function RunFailure({ run, pending, retryLocked, onRetry }: RunFailureProps) {
  return (
    <section className="trip-failure">
      <p className="trip-failure-title">{STAGE_TEXT[run.stage].failed}</p>
      <p className="trip-progress-help">{retryLocked ? AI_CREDITS_EMPTY_NOTICE : "같은 조건으로 다시 시도할 수 있어요."}</p>
      {run.error ? (
        <details className="trip-failure-detail">
          <summary>자세한 이유</summary>
          <p>{run.error}</p>
        </details>
      ) : null}
      <button
        type="button"
        className={`trip-primary-button ${retryLocked ? "is-locked" : ""}`.trim()}
        disabled={pending || retryLocked}
        onClick={onRetry}
      >
        다시 시도
      </button>
    </section>
  );
}

// 식당 둘러보기 위 줄의 상태. running: 실행 중, done: 둘러보는 동안 성공으로 끝남, failed: 실패한 실행이 있음,
// idle: 실행 중이 아닐 때 연 둘러보기(page는 둘러보기를 연 단계 페이지)
export type BrowseRunState =
  | { kind: "running"; run: TripRun }
  | { kind: "done"; stage: RunStage }
  | { kind: "failed"; stage: RunStage }
  | { kind: "idle"; page: RunStage };

interface BrowseStripProps {
  state: BrowseRunState;
  // 둘러보기를 닫고 연 단계 페이지로 돌아간다
  onBack: () => void;
  // 끝난 단계의 결과 페이지로 옮긴다
  onView: () => void;
}

// 식당 둘러보기 맨 위 줄: 만드는 동안 진행 상태, 끝나면 결과 보기, 실패하면 내 일정으로 돌아가기.
// 실행 중이 아닐 때는 연 단계 페이지로 돌아가는 링크만 둔다
export function BrowseStrip({ state, onBack, onView }: BrowseStripProps) {
  if (state.kind === "running") {
    return <BrowseRunningStrip run={state.run} onBack={onBack} />;
  }
  if (state.kind === "done") {
    return (
      <div className="trip-browse-strip is-done">
        <Check strokeWidth={3} aria-hidden="true" />
        <span className="trip-browse-strip-text">
          <strong>{STAGE_TEXT[state.stage].done}</strong>
        </span>
        <button type="button" className="trip-primary-button" onClick={onView}>
          {STAGE_TEXT[state.stage].view}
        </button>
      </div>
    );
  }
  if (state.kind === "failed") {
    return (
      <div className="trip-browse-strip is-failed">
        <span className="trip-browse-strip-text">
          <strong>{STAGE_TEXT[state.stage].failed}</strong>
        </span>
        <button type="button" className="trip-browse-strip-back" onClick={onBack}>
          내 일정 보기
        </button>
      </div>
    );
  }
  return (
    <button type="button" className="restaurants-back trip-browse-back" onClick={onBack}>
      <ArrowLeft aria-hidden="true" />
      {STAGE_TEXT[state.page].back}
    </button>
  );
}

// 실행 중인 위 줄. 탭 제목은 숨겨 둔 단계 페이지의 진행 카드가 붙인다
function BrowseRunningStrip({ run, onBack }: { run: TripRun; onBack: () => void }) {
  const elapsedSeconds = useElapsedSeconds(run.created_at);

  return (
    <div className="trip-browse-strip">
      <span className="trip-progress-step-icon is-spinner" aria-hidden="true" />
      <span className="trip-browse-strip-text">
        <strong>{runDoingText(run)}</strong> <span className="trip-browse-strip-elapsed">· {formatElapsed(elapsedSeconds)}</span>
      </span>
      <button type="button" className="trip-browse-strip-back" onClick={onBack}>
        내 일정 보기
      </button>
    </div>
  );
}
