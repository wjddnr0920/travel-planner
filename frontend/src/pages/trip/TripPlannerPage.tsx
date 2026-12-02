import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";

import { confirmTripStage, getTrip, getTripRun, retryTripRun } from "../../api";
import { RunFailure, RunProgress } from "../../components/trip/TripRunStatus";
import TripStageRail from "../../components/trip/TripStageRail";
import { countTripDays, formatDays, formatTime, formatTripDate, formatTripLength } from "../../lib/tripFormat";
import { STAGES, currentStagePage } from "../../lib/tripStages";
import type { TripRun, TripWithRun } from "../../types";
import PlaceReviewPage from "./PlaceReviewPage";
import RouteReviewPage from "./RouteReviewPage";
import SchedulePage from "./SchedulePage";
import type { TripStagePageProps } from "./tripStagePage";

// 실행 진행 상태를 다시 조회하는 간격(ms)
const RUN_POLL_INTERVAL_MS = 3000;

// 확인을 기다리는 단계의 안내와 확정 버튼. next는 확정하면 다시 만드는 다음 단계 결과
const REVIEW_TEXT = {
  places: {
    message: "장소 계획이 끝났어요. 도시와 관광지를 확인한 뒤 동선을 만들어요.",
    action: "이 장소로 동선 만들기",
    next: "동선을"
  },
  routes: {
    message: "동선 계획이 끝났어요. 방문 순서와 식당을 확인한 뒤 시간표를 만들어요.",
    action: "이 동선으로 시간표 만들기",
    next: "시간표를"
  }
} as const;

function isRunActive(run: TripRun): boolean {
  return run.status === "queued" || run.status === "running";
}

// 확정하면 다음 단계를 다시 만들 날. 다음 단계 결과가 아직 없어 모든 날을 처음 만들 때는 안내하지 않는다
function changedDaysText(changedDays: number[] | null, next: string): string | null {
  if (changedDays === null) {
    return null;
  }
  return changedDays.length > 0
    ? `확정하면 ${formatDays(changedDays)}만 ${next} 다시 만들어요.`
    : `바뀐 날이 없어 ${next} 다시 만들지 않고 넘어가요.`;
}

// 여행 단계 페이지(/trips/:tripId/:stage): 문서·실행 상태를 불러오고 진행 조회·확정·다시 시도를 맡는다.
// 레일과 사이드바 위쪽은 여기서 만들고, 사이드바 내용과 지도는 단계 페이지가 그린다
export default function TripPlannerPage() {
  const { tripId = "", stage } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<TripWithRun | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState(false);
  // 지도에 보여 줄 일차. 단계를 옮겨도 유지한다
  const [selectedDay, setSelectedDay] = useState(1);
  const [mapFitRequestId, setMapFitRequestId] = useState(0);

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
      const result = await request();
      setData(result);
      // 바뀐 날이 없어 실행 없이 단계만 넘어갔으면 다음 단계 페이지로 옮긴다. 실행을 시작했으면 끝날 때 옮긴다
      const stagePage = currentStagePage(result.trip);
      if (result.status !== "running" && stagePage !== stage) {
        navigate(`/trips/${tripId}/${stagePage}`);
      }
    } catch (error: unknown) {
      setActionError(error instanceof Error ? error.message : "요청을 처리하지 못했어요.");
      // 다시 불러오기까지 실패하면 위의 이유만 남긴다
      getTrip(tripId).then(setData, () => undefined);
    } finally {
      setActionPending(false);
    }
  }

  // 일차를 고르면 지도를 그날 장소에 맞춘다
  function selectDay(day: number) {
    setSelectedDay(day);
    setMapFitRequestId((current) => current + 1);
  }

  if (loadError) {
    return (
      <main className="trip-planner-message">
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
      <main className="trip-planner-message">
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
  // 확인을 기다리는 지금 단계 페이지에서만 확정 버튼을 보여 준다
  const reviewStage = status === "review" && viewStage === currentPage && viewStage !== "schedule" ? viewStage : null;
  const changedNotice = reviewStage ? changedDaysText(data.changed_days, REVIEW_TEXT[reviewStage].next) : null;
  // 실행 중이거나 실패한 실행이 있으면 실패한 날 다시 만들기를 숨긴다(실패는 다시 시도로 처리)
  const idle = status === "review" || status === "done";
  // 동선이 실패한 날은 동선·시간표 페이지에서, 시간표가 실패한 날은 시간표 페이지에서 다시 만든다
  const routeFailures = viewStage !== "places" && trip.routes ? trip.routes.failed_route_days.map((item) => item.day) : [];
  const scheduleFailures =
    viewStage === "schedule" && trip.schedule ? trip.schedule.failed_schedule_days.map((item) => item.day) : [];

  const confirm = (confirmedStage: "places" | "routes", days: number[] | null = null) =>
    runAction(() => confirmTripStage(tripId, confirmedStage, trip.revision, days));

  const head = (
    <>
      <div className="plan-sidebar-head">
        <div>
          <Link to="/" className="plan-sidebar-brand">
            JOURNEY
          </Link>
          <h2 className="trip-planner-title">
            {tripInput.prefecture} {formatTripLength(countTripDays(tripInput.entry_date, tripInput.departure_date))}
          </h2>
          <p className="trip-planner-period">
            {formatTripDate(tripInput.entry_date)} {formatTime(tripInput.entry_time)} 입국 ~{" "}
            {formatTripDate(tripInput.departure_date)} {formatTime(tripInput.departure_time)} 출국
          </p>
        </div>
        <div className="plan-sidebar-head-actions">
          <button type="button" className="trip-secondary-button" onClick={() => navigate("/trip-info")}>
            새 여행 만들기
          </button>
        </div>
      </div>

      <div className="trip-planner-status">
        {status === "running" ? <RunProgress run={run} pollError={pollError} /> : null}
        {status === "failed" ? (
          <RunFailure
            run={run}
            pending={actionPending}
            onRetry={() => runAction(() => retryTripRun(tripId, run.id, trip.revision))}
          />
        ) : null}
        {actionError ? <p className="trip-action-error">{actionError}</p> : null}

        {reviewStage ? (
          <section className="trip-review-bar">
            <div className="trip-review-text">
              <p>{REVIEW_TEXT[reviewStage].message}</p>
              {changedNotice ? <p className="trip-review-changed">{changedNotice}</p> : null}
            </div>
            <button
              type="button"
              className="trip-primary-button"
              disabled={actionPending}
              onClick={() => confirm(reviewStage)}
            >
              {REVIEW_TEXT[reviewStage].action}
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
                  onClick={() => confirm("places", routeFailures)}
                >
                  {formatDays(routeFailures)} 동선 다시 만들기
                </button>
              ) : null}
              {scheduleFailures.length > 0 ? (
                <button
                  type="button"
                  className="trip-secondary-button"
                  disabled={actionPending}
                  onClick={() => confirm("routes", scheduleFailures)}
                >
                  {formatDays(scheduleFailures)} 시간표 다시 만들기
                </button>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>
    </>
  );

  const pageProps: TripStagePageProps = {
    data,
    selectedDay,
    onSelectDay: selectDay,
    mapFitRequestId,
    rail: <TripStageRail trip={trip} currentPage={currentPage} viewStage={viewStage} />,
    head
  };

  // 위의 주소 확인을 거치면 동선·시간표 페이지는 그 단계 결과가 있다(지금 단계여도 결과를 저장한 뒤에 그 단계가 된다)
  if (viewStage === "places") {
    return <PlaceReviewPage {...pageProps} places={trip.places} />;
  }
  if (viewStage === "routes") {
    return <RouteReviewPage {...pageProps} routes={trip.routes!} />;
  }
  return <SchedulePage {...pageProps} routes={trip.routes!} schedule={trip.schedule!} />;
}
