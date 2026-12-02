import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";

import { confirmTripStage, getTrip, getTripRun, retryTripRun } from "../api";
import TripPlacesSummary from "../components/trip/TripPlacesSummary";
import TripRoutesSummary from "../components/trip/TripRoutesSummary";
import TripScheduleView from "../components/trip/TripScheduleView";
import { countTripDays, formatTime, formatTripDate, formatTripLength } from "../lib/tripFormat";
import type { FailedDay, RunStage, TripDocument, TripRun, TripWithRun } from "../types";

// 실행 진행 상태를 다시 조회하는 간격(ms)
const RUN_POLL_INTERVAL_MS = 3000;

// 단계 순서. 단계 이름은 페이지 주소, 문서 결과 칼럼 이름과 같다
const STAGES: RunStage[] = ["places", "routes", "schedule"];

const STAGE_TEXT: Record<RunStage, { tab: string; step: string; running: string; failed: string }> = {
  places: { tab: "① 장소", step: "장소 계획", running: "장소를 계획하고 있어요", failed: "장소를 계획하지 못했어요" },
  routes: { tab: "② 동선", step: "동선 계획", running: "동선을 짜고 있어요", failed: "동선을 짜지 못했어요" },
  schedule: { tab: "③ 시간표", step: "시간표", running: "시간표를 만들고 있어요", failed: "시간표를 만들지 못했어요" }
};

// 확인을 기다리는 단계의 안내와 확정 버튼
const REVIEW_TEXT = {
  places: {
    message: "장소 계획이 끝났어요. 도시와 관광지를 확인한 뒤 동선을 만들어요.",
    action: "이 장소로 동선 만들기"
  },
  routes: {
    message: "동선 계획이 끝났어요. 방문 순서와 식당을 확인한 뒤 시간표를 만들어요.",
    action: "이 동선으로 시간표 만들기"
  }
} as const;

function isRunActive(run: TripRun): boolean {
  return run.status === "queued" || run.status === "running";
}

// 문서의 지금 단계 페이지. A가 끝나기 전(input)에는 장소 페이지에서 진행 상태를 보여 준다
function currentStagePage(trip: TripDocument): RunStage {
  return trip.stage === "input" ? "places" : trip.stage;
}

// [{day: 2}, {day: 3}] → "2·3일차"
function formatDays(days: FailedDay[]): string {
  return `${days.map((failedDay) => failedDay.day).join("·")}일차`;
}

function RunProgress({ run, pollError }: { run: TripRun; pollError: string | null }) {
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

function RunFailure({ run, pending, onRetry }: RunFailureProps) {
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

export default function TripPage() {
  const { tripId = "", stage } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<TripWithRun | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState(false);

  // 링크의 여행 ID로 문서·최근 실행·화면 상태를 불러온다
  useEffect(() => {
    const controller = new AbortController();
    getTrip(tripId, controller.signal)
      .then(setData)
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoadError(error instanceof Error ? error.message : "여행 정보를 불러오지 못했어요.");
      });
    return () => controller.abort();
  }, [tripId]);

  // 실행이 끝날 때까지 진행 상태를 주기적으로 조회한다.
  // 끝나면 문서를 다시 불러오고, 성공했으면 문서의 지금 단계 페이지로 옮긴다(예: 장소 확정 → 동선 페이지)
  const runId = data?.run.id;
  const runActive = data ? isRunActive(data.run) : false;
  useEffect(() => {
    if (!runId || !runActive) {
      return;
    }

    const controller = new AbortController();
    let timer = 0;

    const scheduleNextPoll = () => {
      timer = window.setTimeout(async () => {
        try {
          const latest = await getTripRun(tripId, runId, controller.signal);
          setPollError(null);

          if (isRunActive(latest)) {
            setData((current) => (current ? { ...current, run: latest } : current));
            scheduleNextPoll();
            return;
          }

          const loaded = await getTrip(tripId, controller.signal);
          setData(loaded);
          const stagePath = `/trips/${tripId}/${currentStagePage(loaded.trip)}`;
          if (latest.status === "succeeded" && window.location.pathname !== stagePath) {
            navigate(stagePath);
          }
        } catch {
          if (controller.signal.aborted) {
            return;
          }
          // 잠깐 연결이 끊겨도 다음 주기에 다시 조회한다
          setPollError("진행 상태를 불러오지 못했어요. 잠시 후 다시 확인할게요.");
          scheduleNextPoll();
        }
      }, RUN_POLL_INTERVAL_MS);
    };

    scheduleNextPoll();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [tripId, runId, runActive, navigate]);

  // 확정·다시 시도 요청. 받아들이면 새 실행으로 진행 상태를 보여 주고,
  // 거절되면(다른 곳에서 문서가 바뀌었거나 실행 중) 이유를 보여 주고 최신 상태를 다시 불러온다
  async function runAction(request: () => Promise<TripWithRun>) {
    setActionPending(true);
    setActionError(null);
    try {
      setData(await request());
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "요청을 처리하지 못했어요.");
      // 다시 불러오기까지 실패하면 위의 이유만 남긴다
      getTrip(tripId).then(setData, () => undefined);
    } finally {
      setActionPending(false);
    }
  }

  if (loadError) {
    return (
      <main className="page-stack">
        <section className="panel trip-page-panel">
          <p className="trip-failure-title">{loadError}</p>
          <button type="button" className="trip-secondary-button" onClick={() => navigate("/trip-info")}>
            여행 정보 입력하기
          </button>
        </section>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="page-stack">
        <section className="panel trip-page-panel">
          <p className="trip-progress-help">여행을 불러오고 있어요...</p>
        </section>
      </main>
    );
  }

  const { trip, run, status } = data;
  const currentPage = currentStagePage(trip);
  const viewStage = STAGES.find((item) => item === stage);

  // 단계가 없거나 아직 결과가 없는 단계 주소는 문서의 지금 단계 페이지로 옮긴다
  if (!viewStage || (viewStage !== currentPage && trip[viewStage] === null)) {
    return <Navigate to={`/trips/${tripId}/${currentPage}`} replace />;
  }

  const tripInput = trip.input;
  // 실행 중이거나 실패한 실행이 있으면 실패한 날 다시 만들기를 숨긴다(실패는 다시 시도로 처리)
  const idle = status === "review" || status === "done";
  // 동선이 실패한 날은 동선·시간표 페이지에서, 시간표가 실패한 날은 시간표 페이지에서 다시 만든다
  const routeFailures = viewStage !== "places" && trip.routes ? trip.routes.failed_route_days : [];
  const scheduleFailures = viewStage === "schedule" && trip.schedule ? trip.schedule.failed_schedule_days : [];

  const confirm = (confirmedStage: "places" | "routes", days: number[] | null = null) =>
    runAction(() => confirmTripStage(tripId, confirmedStage, trip.revision, days));

  return (
    <main className="page-stack">
      <section className="panel trip-page-panel">
        <header className="trip-result-head">
          <div>
            <p className="section-label">Trip Plan</p>
            <h2>
              {tripInput.prefecture} {formatTripLength(countTripDays(tripInput.entry_date, tripInput.departure_date))}
            </h2>
            <p className="trip-result-period">
              {formatTripDate(tripInput.entry_date)} {formatTime(tripInput.entry_time)} 입국 ~{" "}
              {formatTripDate(tripInput.departure_date)} {formatTime(tripInput.departure_time)} 출국
            </p>
          </div>
          <button type="button" className="trip-secondary-button" onClick={() => navigate("/trip-info")}>
            새 여행 만들기
          </button>
        </header>

        <nav className="trip-stage-tabs" aria-label="여행 단계">
          {STAGES.map((item) =>
            item === currentPage || trip[item] !== null ? (
              <Link
                key={item}
                to={`/trips/${tripId}/${item}`}
                className={`trip-stage-tab ${item === viewStage ? "active" : ""}`.trim()}
                aria-current={item === viewStage ? "page" : undefined}
              >
                {STAGE_TEXT[item].tab}
              </Link>
            ) : (
              <span key={item} className="trip-stage-tab is-disabled">
                {STAGE_TEXT[item].tab}
              </span>
            )
          )}
        </nav>

        {status === "running" ? <RunProgress run={run} pollError={pollError} /> : null}
        {status === "failed" ? (
          <RunFailure
            run={run}
            pending={actionPending}
            onRetry={() => runAction(() => retryTripRun(tripId, run.id, trip.revision))}
          />
        ) : null}
        {actionError ? <p className="trip-action-error">{actionError}</p> : null}

        {status === "review" && viewStage === currentPage && viewStage !== "schedule" ? (
          <section className="trip-review-bar">
            <p>{REVIEW_TEXT[viewStage].message}</p>
            <button
              type="button"
              className="trip-primary-button"
              disabled={actionPending}
              onClick={() => confirm(viewStage)}
            >
              {REVIEW_TEXT[viewStage].action}
            </button>
          </section>
        ) : null}

        {idle && (routeFailures.length > 0 || scheduleFailures.length > 0) ? (
          <section className="trip-retry-days">
            <p>일정을 만들지 못한 날이 있어요. 그날만 다시 만들 수 있어요.</p>
            <div className="trip-retry-actions">
              {routeFailures.length > 0 ? (
                <button
                  type="button"
                  className="trip-secondary-button"
                  disabled={actionPending}
                  onClick={() => confirm("places", routeFailures.map((failedDay) => failedDay.day))}
                >
                  {formatDays(routeFailures)} 동선 다시 만들기
                </button>
              ) : null}
              {scheduleFailures.length > 0 ? (
                <button
                  type="button"
                  className="trip-secondary-button"
                  disabled={actionPending}
                  onClick={() => confirm("routes", scheduleFailures.map((failedDay) => failedDay.day))}
                >
                  {formatDays(scheduleFailures)} 시간표 다시 만들기
                </button>
              ) : null}
            </div>
          </section>
        ) : null}

        {viewStage === "places" && trip.places ? (
          <TripPlacesSummary tripDays={data.trip_days} places={trip.places} />
        ) : null}
        {viewStage === "routes" && trip.routes ? <TripRoutesSummary routes={trip.routes} /> : null}
        {viewStage === "schedule" && trip.routes && trip.schedule ? (
          <TripScheduleView trip={trip} routes={trip.routes} schedule={trip.schedule} />
        ) : null}
      </section>
    </main>
  );
}
