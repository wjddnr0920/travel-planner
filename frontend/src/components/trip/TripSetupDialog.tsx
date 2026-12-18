import { useEffect, useState, type ReactNode } from "react";
import { CalendarClock, Check, CircleAlert, Info, Sparkles, X } from "lucide-react";
import { createPortal } from "react-dom";

import { checkTrip } from "../../api";
import ReloadButton from "../ReloadButton";
import { isMeal, stopName } from "../../lib/itinerary";
import { formatTripDate } from "../../lib/tripFormat";
import { toTripInput } from "../../lib/tripPeriod";
import { useDrawerKeyboard } from "../../lib/useDrawerKeyboard";
import type { ItineraryStop, TripDates, TripInput, TripItinerary, TripPace, TripProblem, TripTimes } from "../../types";
import TripTimeFields, { isCompleteTimes } from "./TripTimeFields";

// 시각·페이스를 바꾼 뒤 서버에 확인하기까지 기다리는 시간(ms). 스피너를 돌리는 동안 요청을 줄인다(창을 열 때는 바로 확인한다)
const CHECK_DELAY_MS = 300;

const PACE_CHOICES: { pace: TripPace; title: string; detail: string }[] = [
  { pace: "빼곡", title: "빼곡한 일정", detail: "많은 곳을 효율적으로" },
  { pace: "널널", title: "여유로운 일정", detail: "느긋하게 깊이 있게" }
];

// 고칠 곳을 여는 버튼(날짜·숙소·공항 고르기). 다른 이유는 장소를 옮기거나 빼서 고친다
const FIX_LABELS: Partial<Record<TripProblem["kind"], string>> = {
  missing_dates: "날짜 정하기",
  too_many_days: "날짜 바꾸기",
  missing_hotel: "숙소 고르기",
  missing_arrival_airport: "입국 공항 고르기",
  missing_departure_airport: "출국 공항 고르기"
};

// "두 가지를 고치면"처럼 셀 때 쓰는 우리말 수
const COUNT_WORDS = ["", "한", "두", "세", "네"];

// 무엇을 만드는 창인지: AI 동선, 시간표(AI를 쓰지 않는다)
export type SetupGoal = "routes" | "schedule";

const GOAL_TEXT: Record<SetupGoal, { title: string; lead: string; create: string; missing: string; ready: string }> = {
  routes: {
    title: "AI로 동선 최적화하기",
    lead: "모아 둔 장소로 날짜별 방문 순서와 점심·저녁 자리를 정해요.",
    create: "동선 최적화하기",
    missing: "입국·출국 시각과 여행 페이스를 골라 주세요.",
    ready: "동선을 최적화할 수 있어요"
  },
  schedule: {
    title: "시간표 만들기",
    lead: "지금 순서와 머무는 시간으로 이동까지 넣은 시간표를 만들어요.",
    create: "시간표 만들기",
    missing: "입국·출국 시각을 골라 주세요.",
    ready: "시간표를 만들 수 있어요"
  }
};

// 창에 넣고 있는 값. 입출국 시각과 페이스는 고르기 전에는 비어 있다
export interface SetupDraft {
  times: TripTimes;
  pace: TripPace | null;
}

// 일정에서 한 종류의 곳을 "1일차 이름, 2일차 이름" 꼴로 모은다
function dayStopNames(itinerary: TripItinerary, pick: (stop: ItineraryStop) => boolean): string {
  return itinerary.days
    .flatMap((day) => day.stops.filter(pick).map((stop) => `${day.day}일차 ${stopName(stop)}`))
    .join(", ");
}

interface CheckRowProps {
  // pending: 시각을 다 골라 서버 확인을 통과하기 전의 줄(회색 체크), ok: 확인을 통과한 줄(초록 체크)
  state: "ok" | "pending" | "bad" | "info";
  children: ReactNode;
  action?: { label: string; onClick: () => void };
}

function CheckRow({ state, children, action }: CheckRowProps) {
  const Icon = state === "bad" ? CircleAlert : state === "info" ? Info : Check;
  return (
    <li className={`manual-ai-check is-${state}`}>
      <Icon className="manual-ai-check-icon" aria-hidden="true" />
      <span className="manual-ai-check-text">{children}</span>
      {action ? (
        <button type="button" className="manual-ai-check-action" onClick={action.onClick}>
          {action.label}
        </button>
      ) : null}
    </li>
  );
}

interface TripSetupDialogProps {
  goal: SetupGoal;
  tripId: string;
  prefecture: string;
  // 저장한 일정 문서(창을 열기 전에 편집을 저장한다)
  itinerary: TripItinerary;
  dates: TripDates | null;
  draft: SetupDraft;
  onDraftChange: (draft: SetupDraft) => void;
  pending: boolean;
  onClose: () => void;
  onCreate: () => void;
  // 고칠 곳(날짜·숙소·공항 고르기)을 연다. 창은 닫힌다
  onFix: (kind: TripProblem["kind"]) => void;
}

// 어떤 입력(key)의 몇 번째 확인(attempt)에 받은 답인지
type CheckResult = { key: string; attempt: number } & ({ problems: TripProblem[] } | { error: string });

// AI 동선이나 시간표를 만들기 전의 창: 입출국·하루 시작·하루 끝 시각(AI는 페이스까지)을 받고,
// 지금은 만들 수 없는 이유(서버가 미리 확인)와 고칠 곳을 보여 준다. 열자마자 시각과 상관없는 이유(날짜·숙소·공항·장소 0곳)를 확인하고,
// 시각을 다 고르면 모든 이유를 확인한다. 다 고르고 고칠 것이 없을 때만 만들 수 있다.
// 사이드바 안에 그리면 화면 전체를 덮지 못해(사이드바의 흐림 효과가 fixed의 기준이 된다) body에 그려 화면 가운데에 띄운다
export default function TripSetupDialog({
  goal,
  tripId,
  prefecture,
  itinerary,
  dates,
  draft,
  onDraftChange,
  pending,
  onClose,
  onCreate,
  onFix
}: TripSetupDialogProps) {
  const [timeOpen, setTimeOpen] = useState(false);
  const [check, setCheck] = useState<CheckResult | null>(null);
  // 확인하지 못해 같은 값으로 다시 확인할 때마다 늘린다
  const [checkAttempt, setCheckAttempt] = useState(0);
  const text = GOAL_TEXT[goal];
  const withAi = goal === "routes";
  const complete = isCompleteTimes(draft.times) && (!withAi || draft.pace !== null);
  // 다 고르기 전에는 시각 없이 보내 시각과 상관없는 이유만 확인한다
  const checkKey = JSON.stringify(
    toTripInput(prefecture, { dates, times: complete ? draft.times : null, pace: draft.pace })
  );

  // 만들 수 없는 이유를 서버에 확인한다. 창을 열 때(아직 받은 답이 없을 때)는 바로,
  // 다 고른 값이 바뀐 뒤에는 조금 기다렸다가 묻는다
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      checkTrip(tripId, goal, JSON.parse(checkKey) as TripInput, controller.signal).then(
        (problems) => setCheck({ key: checkKey, attempt: checkAttempt, problems }),
        (error: unknown) => {
          if (!controller.signal.aborted) {
            setCheck({
              key: checkKey,
              attempt: checkAttempt,
              error: error instanceof Error ? error.message : "확인하지 못했어요."
            });
          }
        }
      );
    }, check === null ? 0 : CHECK_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [tripId, goal, checkKey, checkAttempt]);

  // 시각 창이 열려 있으면 Esc는 시각 창이 먼저 닫는다
  const { panelRef, closeButtonRef, onKeyDown } = useDrawerKeyboard({ open: true, onClose, onEscape: () => timeOpen });

  // 지금 값으로 받은 확인 결과. 다시 확인하는 동안 확인 줄(문제·제목·체크 색)은 앞 결과(check)를 그대로 보여 준다
  const result = check !== null && check.key === checkKey && check.attempt === checkAttempt ? check : null;
  const problems = check !== null && "problems" in check ? check.problems : [];
  // 다 고른 값으로 확인해 통과했다
  const passed = complete && check !== null && "problems" in check && problems.length === 0;
  const placeState = passed ? "ok" : "pending";
  const chosenMeals = dayStopNames(itinerary, (stop) => isMeal(stop) && stop.chosen);
  const cafes = dayStopNames(itinerary, (stop) => stop.kind === "cafe");
  const bars = dayStopNames(itinerary, (stop) => stop.kind === "bar");
  // 만들기는 지금 값의 확인이 통과했을 때만
  const canCreate = passed && result !== null && !pending;
  // 다 고른 값을 확인하지 못했다. 그대로 다시 확인할 수 있게 한다
  const checkFailed = complete && result !== null && "error" in result;

  let note: { text: string; tone: string } | null = null;
  if (!complete) {
    note = { text: text.missing, tone: "" };
  } else if (result === null) {
    note = { text: "만들 수 있는지 확인하고 있어요…", tone: "" };
  } else if ("error" in result) {
    note = { text: result.error, tone: "is-error" };
  } else if (problems.length > 0) {
    note = {
      text: `${COUNT_WORDS[problems.length] ? `${COUNT_WORDS[problems.length]} 가지` : `${problems.length}가지`}를 고치면 ${text.ready}.`,
      tone: "is-warning"
    };
  }

  // [다시 확인하기]는 누르면 사라지니 초점을 닫기 버튼으로 옮긴다(다음 Esc·Tab이 창 안에서 이어지게)
  function recheck() {
    closeButtonRef.current!.focus();
    setCheckAttempt((attempt) => attempt + 1);
  }

  const airportName = (airport: TripItinerary["arrival_airport"]) => airport?.place_name ?? "공항 미정";
  const Icon = withAi ? Sparkles : CalendarClock;

  return createPortal(
    <div
      className="trip-modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      {/* 창 바탕을 누르면 창이 초점을 받아, 그 뒤에도 Esc·Tab이 창에서 먹는다 */}
      <section
        ref={panelRef}
        className="manual-ai-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-ai-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="manual-ai-head">
          <div>
            <h2 id="manual-ai-title">
              <Icon aria-hidden="true" />
              {text.title}
            </h2>
            <p>{text.lead}</p>
          </div>
          <button ref={closeButtonRef} type="button" className="manual-ai-close" aria-label="닫기" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>

        <section className="manual-ai-section" aria-label="시각">
          <p className="manual-ai-section-title">시각</p>
          <TripTimeFields
            value={draft.times}
            entryDetail={`${dates ? formatTripDate(dates.entry_date) : "날짜 미정"} · ${airportName(itinerary.arrival_airport)}`}
            departureDetail={`${dates ? formatTripDate(dates.departure_date) : "날짜 미정"} · ${airportName(itinerary.departure_airport)}`}
            onChange={(times) => onDraftChange({ ...draft, times })}
            onOpenChange={setTimeOpen}
          />
        </section>

        {withAi ? (
          <section className="manual-ai-section" aria-label="여행 페이스">
            <p className="manual-ai-section-title">여행 페이스</p>
            <div className="trip-option-grid trip-option-grid--pace">
              {PACE_CHOICES.map((choice) => (
                <button
                  key={choice.pace}
                  type="button"
                  className={`trip-option-card ${draft.pace === choice.pace ? "active" : ""}`.trim()}
                  aria-pressed={draft.pace === choice.pace}
                  onClick={() => onDraftChange({ ...draft, pace: choice.pace })}
                >
                  <strong>{choice.title}</strong>
                  <span>{choice.detail}</span>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {/* 첫 확인 답이 오기 전에는 그리지 않는다(확인하지 않은 목록이 잠깐 보였다가 바뀌지 않게).
            시간표는 고칠 것이 있을 때만 보여 준다 */}
        {check !== null && (withAi || problems.length > 0) ? (
          <div className="manual-ai-checks">
            <p className="manual-ai-section-title">
              {problems.length > 0 ? "아래를 고쳐야 만들 수 있어요" : passed ? "만들기 전에 확인했어요" : "만들면 이렇게 해요"}
            </p>
            <ul>
              {problems.length > 0 ? (
                problems.map((problem) => {
                  // 날짜를 정하기 전에는 [날짜 정하기]가 같은 날짜 칸을 열어, 일수를 줄이는 버튼을 또 두지 않는다
                  const fixLabel = problem.kind === "too_many_days" && dates === null ? undefined : FIX_LABELS[problem.kind];
                  return (
                    <CheckRow
                      key={problem.message}
                      state="bad"
                      action={fixLabel ? { label: fixLabel, onClick: () => onFix(problem.kind) } : undefined}
                    >
                      {problem.message}
                    </CheckRow>
                  );
                })
              ) : (
                <>
                  {itinerary.hotel ? (
                    <CheckRow state={placeState}>
                      <b>숙소</b> · {itinerary.hotel.place_name}
                    </CheckRow>
                  ) : null}
                  {chosenMeals ? (
                    <CheckRow state={placeState}>
                      <b>고른 식당</b> · {chosenMeals}
                      <span className="manual-ai-check-sub">고른 끼니는 그대로 두고, 몇 시에 먹을지는 AI가 정해요.</span>
                    </CheckRow>
                  ) : null}
                  {cafes ? (
                    <CheckRow state={placeState}>
                      <b>카페</b> · {cafes}
                      <span className="manual-ai-check-sub">들를 곳으로 넣어요.</span>
                    </CheckRow>
                  ) : null}
                  {bars ? (
                    <CheckRow state={placeState}>
                      <b>바</b> · {bars}
                      <span className="manual-ai-check-sub">들를 곳으로 넣어요.</span>
                    </CheckRow>
                  ) : null}
                  <CheckRow state="info">빈 끼니는 후기 있는 식당으로 채워요.</CheckRow>
                  <CheckRow state="info">직접 정한 순서는 바뀌고, 직접 고친 머무는 시간은 그대로 둬요.</CheckRow>
                </>
              )}
            </ul>
          </div>
        ) : null}

        <div className="manual-ai-footer">
          {note ? (
            <div className={`manual-ai-note ${note.tone}`.trim()}>
              <p>{note.text}</p>
              {checkFailed ? <ReloadButton compact label="다시 확인하기" onClick={recheck} /> : null}
            </div>
          ) : (
            <span />
          )}
          <div className="manual-ai-actions">
            <button type="button" className="trip-secondary-button" onClick={onClose}>
              취소
            </button>
            <button type="button" className="trip-primary-button" disabled={!canCreate} onClick={onCreate}>
              {text.create}
            </button>
          </div>
        </div>
      </section>
    </div>,
    document.body
  );
}
