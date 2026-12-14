import { useEffect, useState } from "react";
import { ArrowRight, Check, Link2, PencilLine, Sparkles, X } from "lucide-react";
import { Link } from "react-router-dom";

import { getTrip, getTripRun } from "../../api";
import { isFoodPlace } from "../../lib/placesDraft";
import { PREFECTURE_BY_VALUE, toPrefectureImageSrc } from "../../lib/prefectures";
import { removeRecentTrip, useRecentTripIds } from "../../lib/recentTrips";
import { missedAirportDeadline } from "../../lib/scheduleNotices";
import { countTripDays, formatTripDate, formatTripLength } from "../../lib/tripFormat";
import { RUN_POLL_INTERVAL_MS, isRunActive } from "../../lib/tripRuns";
import { STAGE_TEXT, currentStagePage } from "../../lib/tripStages";
import type { TripDocument, TripWithRun } from "../../types";

const REMOVE_CONFIRM_MESSAGE = "이 여행을 내 여행 목록에서 뺄까요? 여행은 지워지지 않지만, 링크가 없으면 다시 찾을 수 없어요.";
// 링크를 복사했다고 보여 주는 시간(ms)
const COPIED_NOTICE_MS = 2000;

type CardLoad =
  | { status: "loading" }
  | { status: "loaded"; data: TripWithRun }
  | { status: "failed"; message: string };

interface TripStatusView {
  tone: "manual" | "running" | "review" | "failed" | "done";
  text: string;
  // 여행 페이지로 가는 버튼 문구
  action: string;
  // B·C에서 끝낸 일차 수. 진행 막대로 보여 준다
  progress: { done: number; total: number } | null;
}

// 여행 날짜와 기간. 날짜를 정하지 않은 직접 일정은 일차 수만 보여 준다
function formatTripPeriod(trip: TripDocument): string {
  const { input } = trip;
  if (input.entry_date === null) {
    return `날짜 미정 · ${trip.places!.days.length}일`;
  }
  const length = formatTripLength(countTripDays(input.entry_date, input.departure_date));
  if (input.entry_date === input.departure_date) {
    return `${formatTripDate(input.entry_date)} · ${length}`;
  }
  return `${formatTripDate(input.entry_date)} – ${formatTripDate(input.departure_date)} · ${length}`;
}

// 여행 상태를 카드 문구로 바꾼다. 진행·실패 문구는 여행 페이지와 같은 단계 문구를 쓴다.
// 시간표까지 만들었는데 공항 도착 마감을 30분 넘게 넘긴 날이 있으면 비행기를 놓칠 수 있어, 일정 종류와 상관없이 그것부터 알린다.
// 직접 일정은 AI로 동선·시간표를 만드는 중이거나 실패했을 때만 AI 일정과 같은 문구를 쓰고, 그 밖에는 모은 장소 수를 보여 준다
function describeTripStatus({ trip, run, status }: TripWithRun): TripStatusView {
  if (status === "done" && trip.schedule!.daily_routes.some((route) => missedAirportDeadline(route.daily_schedule))) {
    return { tone: "failed", text: "공항 도착 마감을 넘긴 날이 있어요", action: "시간표 보기", progress: null };
  }

  if (trip.mode === "manual" && status !== "running" && status !== "failed") {
    const places = trip.places!.days.flatMap((day) => day.places);
    const attractionCount = places.filter((place) => !isFoodPlace(place)).length;
    const restaurantCount = places.filter((place) => place.kind === "restaurant").length;
    const cafeCount = places.filter((place) => place.kind === "cafe").length;
    const barCount = places.filter((place) => place.kind === "bar").length;
    const counts = [
      attractionCount > 0 ? `관광지 ${attractionCount}곳` : null,
      restaurantCount > 0 ? `식당 ${restaurantCount}곳` : null,
      cafeCount > 0 ? `카페 ${cafeCount}곳` : null,
      barCount > 0 ? `바 ${barCount}곳` : null
    ].filter((count) => count !== null);
    return {
      tone: "manual",
      text: counts.length > 0 ? counts.join(" · ") : "아직 넣은 장소가 없어요",
      action: "이어서 만들기",
      progress: null
    };
  }

  if (status === "running") {
    const activeRun = run!;
    if (activeRun.status === "queued") {
      return { tone: "running", text: "앞선 여행이 끝나기를 기다리고 있어요", action: "진행 상황 보기", progress: null };
    }
    const runningText = STAGE_TEXT[activeRun.stage].running;
    // 일차 진행은 B·C만 남긴다(끝낸 일차 수와 전체 일차 수를 함께 저장)
    const progress = activeRun.total_days ? { done: activeRun.done_days!, total: activeRun.total_days } : null;
    return {
      tone: "running",
      text: progress ? `${runningText} · ${progress.done}/${progress.total}일` : runningText,
      action: "진행 상황 보기",
      progress
    };
  }

  if (status === "failed") {
    return { tone: "failed", text: STAGE_TEXT[run!.stage].failed, action: "이어서 보기", progress: null };
  }

  if (status === "review") {
    return {
      tone: "review",
      text: `${STAGE_TEXT[currentStagePage(trip)].step}을 확인해 주세요`,
      action: "이어서 보기",
      progress: null
    };
  }

  // 시간표 단계까지 끝났어도 시간표를 만들지 못한 날이 있을 수 있다
  if (trip.schedule!.failed_schedule_days.length > 0) {
    return { tone: "failed", text: "시간표를 만들지 못한 날이 있어요", action: "시간표 보기", progress: null };
  }
  return { tone: "done", text: "시간표 완성", action: "시간표 보기", progress: null };
}

// 목록에서만 뺀다. 링크를 잃으면 다시 찾을 수 없어 한 번 확인한다
function confirmRemoveTrip(tripId: string) {
  if (window.confirm(REMOVE_CONFIRM_MESSAGE)) {
    removeRecentTrip(tripId);
  }
}

function LoadedTripCard({ data }: { data: TripWithRun }) {
  const { trip } = data;
  // 서버는 도도부현 이름을 목록과 맞춰 보지 않는다. 목록에 없는 이름이면 사진 없이 둔다
  const prefecture = PREFECTURE_BY_VALUE.get(trip.input.prefecture);
  const view = describeTripStatus(data);
  const [copyResult, setCopyResult] = useState<"copied" | "failed" | null>(null);

  useEffect(() => {
    if (copyResult !== "copied") {
      return;
    }
    const timer = window.setTimeout(() => setCopyResult(null), COPIED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [copyResult]);

  // 다른 기기에서 열 수 있게 여행 링크를 복사한다. 브라우저가 클립보드를 막으면 실패를 알린다
  async function copyTripLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/trips/${trip.id}`);
      setCopyResult("copied");
    } catch {
      setCopyResult("failed");
    }
  }

  return (
    <article className="main-trip-card">
      <div className="main-trip-media">
        {prefecture ? <img src={toPrefectureImageSrc(prefecture)} alt="" loading="lazy" /> : null}
        <span className="main-trip-kind">
          {trip.mode === "ai" ? <Sparkles aria-hidden="true" /> : <PencilLine aria-hidden="true" />}
          {trip.mode === "ai" ? "AI 추천 일정" : "직접 만드는 일정"}
        </span>
      </div>
      <div className="main-trip-body">
        <div className="main-trip-heading">
          <h3>{trip.input.prefecture}</h3>
          <p>{formatTripPeriod(trip)}</p>
        </div>
        <div className="main-trip-status">
          <p className={`main-trip-status-chip main-trip-status-chip--${view.tone}`}>{view.text}</p>
          {view.progress ? (
            <div
              className="main-trip-progress"
              role="progressbar"
              aria-label="끝낸 일차"
              aria-valuemin={0}
              aria-valuemax={view.progress.total}
              aria-valuenow={view.progress.done}
            >
              <span style={{ width: `${(view.progress.done / view.progress.total) * 100}%` }} />
            </div>
          ) : null}
        </div>
        <div className="main-trip-actions">
          <Link className="main-trip-open" to={`/trips/${trip.id}`}>
            {view.action}
            <ArrowRight aria-hidden="true" />
          </Link>
          <button
            type="button"
            className={`main-trip-icon-button ${copyResult === "copied" ? "is-done" : ""}`.trim()}
            aria-label="여행 링크 복사"
            title="여행 링크 복사"
            onClick={copyTripLink}
          >
            {copyResult === "copied" ? <Check aria-hidden="true" /> : <Link2 aria-hidden="true" />}
          </button>
          <button
            type="button"
            className="main-trip-icon-button"
            aria-label="목록에서 빼기"
            title="목록에서 빼기"
            onClick={() => confirmRemoveTrip(trip.id)}
          >
            <X aria-hidden="true" />
          </button>
          <span className="main-sr-only" role="status">
            {copyResult === "copied" ? "링크를 복사했어요" : ""}
          </span>
        </div>
        {copyResult === "failed" ? (
          <p className="main-trip-error" role="alert">
            링크를 복사하지 못했어요. 여행을 열어 주소창에서 복사해 주세요.
          </p>
        ) : null}
      </div>
    </article>
  );
}

// 여행마다 지금 상태를 불러온다. 불러오는 동안은 자리만 잡아 두고, 실패하면 이 카드에만 이유를 보여 준다
function RecentTripCard({ tripId }: { tripId: string }) {
  const [load, setLoad] = useState<CardLoad>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    getTrip(tripId, controller.signal)
      .then((data) => setLoad({ status: "loaded", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoad({ status: "failed", message: error instanceof Error ? error.message : "여행 정보를 불러오지 못했어요." });
      });
    return () => controller.abort();
  }, [tripId]);

  // 만드는 중이면(순서를 기다리는 중 포함) 진행 상태를 주기적으로 확인해 문구와 막대를 바꾸고,
  // 끝나면 여행을 다시 불러와 카드를 새로 그린다. 확인하지 못하면 카드는 그대로 두고 다음 주기에 다시 확인한다.
  // 탭이 가려져 있으면 멈추고(여행 화면과 달리 탭 제목에 진행을 보여 주지 않는다), 다시 보이면 바로 확인한다
  const run = load.status === "loaded" ? load.data.run : null;
  const runId = run?.id;
  const runActive = run ? isRunActive(run) : false;
  useEffect(() => {
    if (!runId || !runActive) {
      return;
    }

    const controller = new AbortController();
    let timer = 0;
    // 확인하는 중에 탭이 다시 보여도 겹쳐 확인하지 않는다(그 확인이 끝나면 다음 확인을 잡는다)
    let checking = false;

    const scheduleNextCheck = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible") {
        timer = window.setTimeout(checkRun, RUN_POLL_INTERVAL_MS);
      }
    };

    const checkRun = async () => {
      checking = true;
      try {
        const latest = await getTripRun(tripId, runId, controller.signal);
        if (isRunActive(latest)) {
          setLoad((current) =>
            current.status === "loaded" ? { status: "loaded", data: { ...current.data, run: latest } } : current
          );
          scheduleNextCheck();
          return;
        }
        setLoad({ status: "loaded", data: await getTrip(tripId, controller.signal) });
      } catch {
        if (!controller.signal.aborted) {
          scheduleNextCheck();
        }
      } finally {
        checking = false;
      }
    };

    const handleVisibilityChange = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "visible" && !checking) {
        void checkRun();
      }
    };

    scheduleNextCheck();
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [tripId, runId, runActive]);

  if (load.status === "loading") {
    return (
      <article className="main-trip-card is-loading" aria-busy="true" aria-label="여행을 불러오는 중">
        <div className="main-trip-media" />
        <div className="main-trip-body">
          <div className="main-trip-heading">
            <span className="main-trip-skeleton main-trip-skeleton--title" />
            <span className="main-trip-skeleton" />
          </div>
          <span className="main-trip-skeleton main-trip-skeleton--chip" />
          <div className="main-trip-actions">
            <span className="main-trip-skeleton main-trip-skeleton--button" />
          </div>
        </div>
      </article>
    );
  }

  if (load.status === "failed") {
    return (
      <article className="main-trip-card">
        <div className="main-trip-media" />
        <div className="main-trip-body">
          <div className="main-trip-heading">
            <h3>여행을 불러오지 못했어요</h3>
            <p>{load.message}</p>
          </div>
          <div className="main-trip-actions">
            <button type="button" className="main-trip-remove" onClick={() => confirmRemoveTrip(tripId)}>
              목록에서 빼기
            </button>
          </div>
        </div>
      </article>
    );
  }

  return <LoadedTripCard data={load.data} />;
}

// 메인 화면의 내 여행: 이 브라우저에서 연 여행을 최근 순으로 보여 준다. 연 여행이 없으면 섹션을 숨긴다
export default function RecentTrips() {
  const tripIds = useRecentTripIds();
  if (tripIds.length === 0) {
    return null;
  }

  return (
    <section id="my-trips" className="main-trips" aria-labelledby="main-trips-title">
      <div className="main-section-head">
        <p className="main-eyebrow">MY TRIPS</p>
        <h2 id="main-trips-title">내 여행</h2>
        <p className="main-section-lead">이 브라우저에서 연 여행이에요. 로그인이 없어서, 다른 기기에서는 여행 링크로 열어 주세요.</p>
      </div>
      <ul className="main-trip-list">
        {tripIds.map((tripId) => (
          <li key={tripId}>
            <RecentTripCard tripId={tripId} />
          </li>
        ))}
      </ul>
    </section>
  );
}
