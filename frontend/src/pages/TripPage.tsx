import { useEffect, useState } from "react";
import { MapPin, TrainFront, Utensils } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";

import { getTrip, getTripRun } from "../api";
import GooglePlanMap from "../components/GooglePlanMap";
import { toMapSearchDestination } from "../lib/plannerHelpers";
import { countTripDays, formatClock, formatTime, formatTripDate, formatTripLength } from "../lib/tripFormat";
import type {
  PlanRoutePoint,
  RunStage,
  TripDailyRoute,
  TripDocument,
  TripRoutesResult,
  TripRun,
  TripScheduleBlock,
  TripScheduleResult
} from "../types";

// 실행 진행 상태를 다시 조회하는 간격(ms)
const RUN_POLL_INTERVAL_MS = 3000;

const RUN_STAGE_STEPS: Array<{ stage: RunStage; label: string }> = [
  { stage: "places", label: "장소 계획" },
  { stage: "routes", label: "동선 계획" },
  { stage: "schedule", label: "시간표" }
];

function isRunActive(run: TripRun | null): boolean {
  return run?.status === "queued" || run?.status === "running";
}

// 그날 방문 순서대로 지도에 찍을 장소. 기준 장소에서 바로 하는 식사처럼 같은 장소가 이어지면 한 번만 찍는다
function toMapPoints(route: TripDailyRoute | undefined): PlanRoutePoint[] {
  if (!route) {
    return [];
  }

  const places = [route.transit_legs[0].origin.place, ...route.transit_legs.map((leg) => leg.destination.place)];
  const points: PlanRoutePoint[] = [];

  for (const place of places) {
    if (points.length > 0 && points[points.length - 1].placeId === place.place_id) {
      continue;
    }
    points.push({
      placeId: place.place_id,
      placeName: place.place_name,
      lat: place.latitude,
      lng: place.longitude,
      pointType: place.place_type
    });
  }
  return points;
}

function TimelineBlock({ block }: { block: TripScheduleBlock }) {
  const timeRange = `${formatClock(block.start_at)}~${formatClock(block.end_at)}`;

  if (block.type === "move") {
    return (
      <li className="trip-timeline-item trip-timeline-item--move">
        <span className="trip-timeline-time">{timeRange}</span>
        <div className="trip-timeline-body">
          <p className="trip-timeline-title">
            <TrainFront className="trip-timeline-icon" aria-hidden="true" />
            {block.title}
          </p>
          <p className="trip-timeline-meta">
            {block.minutes}분 이동
            {block.is_estimated ? <span className="trip-badge">추정</span> : null}
          </p>
          <p className="trip-timeline-description">{block.description}</p>
        </div>
      </li>
    );
  }

  if (block.type === "meal") {
    return (
      <li className={`trip-timeline-item trip-timeline-item--meal ${block.restaurant_id ? "" : "is-unassigned"}`.trim()}>
        <span className="trip-timeline-time">{timeRange}</span>
        <div className="trip-timeline-body">
          <p className="trip-timeline-title">
            <Utensils className="trip-timeline-icon" aria-hidden="true" />
            {block.title}
          </p>
          <p className="trip-timeline-meta">{block.description}</p>
        </div>
      </li>
    );
  }

  return (
    <li className="trip-timeline-item trip-timeline-item--visit">
      <span className="trip-timeline-time">{timeRange}</span>
      <div className="trip-timeline-body">
        <p className="trip-timeline-title">
          <MapPin className="trip-timeline-icon" aria-hidden="true" />
          {block.title}
        </p>
        <p className="trip-timeline-meta">{block.minutes}분 관람</p>
      </div>
    </li>
  );
}

function RunProgress({ run, pollError }: { run: TripRun; pollError: string | null }) {
  const activeIndex = RUN_STAGE_STEPS.findIndex((step) => step.stage === run.stage);

  return (
    <section className="trip-progress">
      <p className="trip-progress-title">
        {run.status === "queued" ? "앞선 여행이 끝나기를 기다리고 있어요" : "일정을 만들고 있어요"}
      </p>
      <ol className="trip-progress-steps">
        {RUN_STAGE_STEPS.map((step, index) => (
          <li
            key={step.stage}
            className={`trip-progress-step ${index < activeIndex ? "is-done" : ""} ${index === activeIndex ? "is-active" : ""}`.trim()}
          >
            <span className="trip-progress-step-label">{step.label}</span>
            {index === activeIndex && run.total_days ? (
              <span className="trip-progress-days">
                {run.done_days}/{run.total_days}일
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      <p className="trip-progress-help">
        교통편을 하나씩 조회해서 몇 분 걸릴 수 있어요. 이 페이지 주소로 나중에 다시 확인할 수 있어요.
      </p>
      {pollError ? <p className="trip-progress-error">{pollError}</p> : null}
    </section>
  );
}

interface TripResultProps {
  trip: TripDocument;
  routes: TripRoutesResult;
  schedule: TripScheduleResult;
}

function TripResult({ trip, routes, schedule }: TripResultProps) {
  const [selectedDay, setSelectedDay] = useState(1);
  const days = routes.daily_route_inputs;
  const dayInput = days.find((day) => day.day === selectedDay);
  const dailyRoute = schedule.daily_routes.find((route) => route.day === selectedDay);
  const failure = [...routes.failed_route_days, ...schedule.failed_schedule_days].find(
    (failedDay) => failedDay.day === selectedDay
  );

  return (
    <div className="trip-result-layout">
      <section className="trip-result-panel">
        <div className="trip-day-tabs" role="tablist" aria-label="일차 선택">
          {days.map((day) => (
            <button
              key={day.day}
              type="button"
              role="tab"
              aria-selected={day.day === selectedDay}
              className={`trip-day-tab ${day.day === selectedDay ? "active" : ""}`.trim()}
              onClick={() => setSelectedDay(day.day)}
            >
              <strong>{day.day}일차</strong>
              <span>{formatTripDate(day.travel_date)}</span>
            </button>
          ))}
        </div>

        {failure ? (
          <p className="trip-day-notice is-error">
            이 날은 일정을 만들지 못했어요.
            <span className="trip-day-notice-reason">{failure.reason}</span>
          </p>
        ) : null}
        {dayInput?.move_only ? (
          <p className="trip-day-notice">
            이동만 하는 날이에요. 관광과 식사 없이 {selectedDay === 1 ? "공항에서 숙소로" : "숙소에서 공항으로"} 이동만 해요.
          </p>
        ) : null}
        {dailyRoute ? (
          <ol className="trip-timeline">
            {dailyRoute.daily_schedule.map((block, index) => (
              <TimelineBlock key={`${block.type}-${block.start_at}-${index}`} block={block} />
            ))}
          </ol>
        ) : null}
      </section>

      <section className="trip-result-map map-stage">
        <GooglePlanMap
          points={toMapPoints(dailyRoute)}
          fallbackQuery={`일본 ${toMapSearchDestination(trip.input.prefecture)}`}
          routeFitRequestId={selectedDay}
          showSearchPanel={false}
          showMapPlaceSearch={false}
        />
      </section>
    </div>
  );
}

export default function TripPage() {
  const { tripId = "" } = useParams();
  const navigate = useNavigate();
  const [trip, setTrip] = useState<TripDocument | null>(null);
  const [run, setRun] = useState<TripRun | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);

  // 링크의 여행 ID로 문서와 최근 실행을 불러온다
  useEffect(() => {
    const controller = new AbortController();
    getTrip(tripId, controller.signal)
      .then((loaded) => {
        setTrip(loaded.trip);
        setRun(loaded.run);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoadError(error instanceof Error ? error.message : "여행 정보를 불러오지 못했어요.");
      });
    return () => controller.abort();
  }, [tripId]);

  // 실행이 끝날 때까지 진행 상태를 주기적으로 조회하고, 끝나면 문서를 다시 불러온다
  const runId = run?.id;
  const runActive = isRunActive(run);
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
          if (latest.status === "succeeded" || latest.status === "failed") {
            const loaded = await getTrip(tripId, controller.signal);
            setTrip(loaded.trip);
          }
          setRun(latest);
          setPollError(null);
          if (latest.status === "queued" || latest.status === "running") {
            scheduleNextPoll();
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
  }, [tripId, runId, runActive]);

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

  if (!trip) {
    return (
      <main className="page-stack">
        <section className="panel trip-page-panel">
          <p className="trip-progress-help">여행을 불러오고 있어요...</p>
        </section>
      </main>
    );
  }

  const tripInput = trip.input;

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

        {run && runActive ? <RunProgress run={run} pollError={pollError} /> : null}

        {run?.status === "failed" ? (
          <section className="trip-failure">
            <p className="trip-failure-title">일정을 만들지 못했어요</p>
            <p className="trip-progress-help">잠시 후 같은 조건으로 다시 만들어 보세요.</p>
            {run.error ? (
              <details className="trip-failure-detail">
                <summary>자세한 이유</summary>
                <p>{run.error}</p>
              </details>
            ) : null}
            <button type="button" className="trip-secondary-button" onClick={() => navigate("/trip-info")}>
              여행 정보 다시 입력하기
            </button>
          </section>
        ) : null}

        {run?.status === "succeeded" && trip.routes && trip.schedule ? (
          <TripResult trip={trip} routes={trip.routes} schedule={trip.schedule} />
        ) : null}
      </section>
    </main>
  );
}
