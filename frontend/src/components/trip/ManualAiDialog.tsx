import { useEffect, useState, type ReactNode } from "react";
import { Check, CircleAlert, Info, PlaneLanding, PlaneTakeoff, Sparkles, Sun, X } from "lucide-react";
import { createPortal } from "react-dom";

import { checkAiRoute } from "../../api";
import ReloadButton from "../ReloadButton";
import TimeSpinnerField from "../TimeSpinnerField";
import { lastCreditNotice, useAiCredits } from "../../lib/aiCredits";
import { formatTripDate } from "../../lib/tripFormat";
import { useDrawerKeyboard } from "../../lib/useDrawerKeyboard";
import type { ManualAiSettings, RouteRunProblem, TripDates, TripPace, TripPlace, TripPlacesDocument } from "../../types";

// 시각·페이스를 바꾼 뒤 서버에 확인하기까지 기다리는 시간(ms). 스피너를 돌리는 동안 요청을 줄인다(창을 열 때는 바로 확인한다)
const CHECK_DELAY_MS = 300;

const PACE_CHOICES: { pace: TripPace; title: string; detail: string }[] = [
  { pace: "빼곡", title: "빼곡한 일정", detail: "많은 곳을 효율적으로" },
  { pace: "널널", title: "여유로운 일정", detail: "느긋하게 깊이 있게" }
];

// 고칠 곳을 여는 버튼(날짜·숙소·공항 고르기). 다른 이유는 장소를 옮기거나 빼서 고친다
const FIX_LABELS: Partial<Record<RouteRunProblem["kind"], string>> = {
  missing_dates: "날짜 정하기",
  too_many_days: "날짜 바꾸기",
  missing_hotel: "숙소 고르기",
  missing_arrival_airport: "입국 공항 고르기",
  missing_departure_airport: "출국 공항 고르기"
};

// "두 가지를 고치면"처럼 셀 때 쓰는 우리말 수
const COUNT_WORDS = ["", "한", "두", "세", "네"];

// AI 창에 넣고 있는 값. 입출국 시각과 페이스는 고르기 전에는 비어 있다
export interface AiSettingsDraft {
  entry_time: string;
  departure_time: string;
  daily_start_time: string;
  pace: TripPace | null;
}

// 저장된 AI 설정으로 창을 채운다(서버 시각 HH:MM:SS → HH:MM). 없으면 하루 시작만 09:00으로 둔다
export function aiSettingsDraft(saved: ManualAiSettings | null): AiSettingsDraft {
  if (saved === null) {
    return { entry_time: "", departure_time: "", daily_start_time: "09:00", pace: null };
  }
  return {
    entry_time: saved.entry_time.slice(0, 5),
    departure_time: saved.departure_time.slice(0, 5),
    daily_start_time: saved.daily_start_time.slice(0, 5),
    pace: saved.pace
  };
}

// 다 골랐으면 서버에 보낼 AI 설정, 아니면 null
function completeSettings(draft: AiSettingsDraft): ManualAiSettings | null {
  if (!draft.entry_time || !draft.departure_time || draft.pace === null) {
    return null;
  }
  return { ...draft, pace: draft.pace };
}

// 장소 문서에서 한 종류의 장소를 "1일차 이름, 2일차 이름" 꼴로 모은다
function dayPlaceNames(places: TripPlacesDocument, pick: (place: TripPlace) => boolean): string {
  return places.days
    .flatMap((day) => day.places.filter(pick).map((place) => `${day.day}일차 ${place.place_name}`))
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

interface TimeRowProps {
  icon: ReactNode;
  tone: "entry" | "departure" | "start";
  label: string;
  detail: string;
  value: string;
  startValue: string;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onChange: (value: string) => void;
}

function TimeRow({ icon, tone, label, detail, value, startValue, open, onToggle, onClose, onChange }: TimeRowProps) {
  return (
    <li className="manual-ai-time">
      <span className={`manual-ai-time-icon is-${tone}`} aria-hidden="true">
        {icon}
      </span>
      <span className="manual-ai-time-label">{label}</span>
      <span className="manual-ai-time-detail">{detail}</span>
      <TimeSpinnerField
        compact
        label={label}
        value={value}
        startValue={startValue}
        open={open}
        onToggle={onToggle}
        onClose={onClose}
        onChange={onChange}
      />
    </li>
  );
}

interface ManualAiDialogProps {
  tripId: string;
  // 저장한 장소 문서(창을 열기 전에 편집을 저장한다)
  places: TripPlacesDocument;
  tripDates: TripDates | null;
  settings: AiSettingsDraft;
  onSettingsChange: (settings: AiSettingsDraft) => void;
  pending: boolean;
  onClose: () => void;
  onCreate: (settings: ManualAiSettings) => void;
  // 고칠 곳(날짜·숙소·공항 고르기)을 연다. 창은 닫힌다
  onFix: (kind: RouteRunProblem["kind"]) => void;
}

// 어떤 값(key)의 몇 번째 확인(attempt)에 받은 답인지
type CheckResult = { key: string; attempt: number } & ({ problems: RouteRunProblem[] } | { error: string });

// 직접 일정의 AI 창: 입출국 시각·하루 시작 시각·페이스를 받고, 모아 둔 장소를 어떻게 다룰지와
// 지금은 만들 수 없는 이유(서버가 미리 확인)를 보여 준다. 열자마자 시각과 상관없는 이유(날짜·일수·숙소·공항·장소 0곳)를 확인하고,
// 시각·페이스를 다 고르면 모든 이유를 확인한다. 다 고르고 고칠 것이 없을 때만 [동선 만들기]를 누를 수 있다.
// 사이드바 안에 그리면 화면 전체를 덮지 못해(사이드바의 흐림 효과가 fixed의 기준이 된다) body에 그려 화면 가운데에 띄운다
export default function ManualAiDialog({
  tripId,
  places,
  tripDates,
  settings,
  onSettingsChange,
  pending,
  onClose,
  onCreate,
  onFix
}: ManualAiDialogProps) {
  const [openTime, setOpenTime] = useState<"entry" | "departure" | "start" | null>(null);
  const [check, setCheck] = useState<CheckResult | null>(null);
  // 확인하지 못해 같은 값으로 다시 확인할 때마다 늘린다
  const [checkAttempt, setCheckAttempt] = useState(0);
  const lastCredit = lastCreditNotice(useAiCredits(), "시간표는");
  const complete = completeSettings(settings);
  // 다 고르기 전에는 "null"(시각과 상관없는 이유만 확인)
  const checkKey = JSON.stringify(complete);

  // 만들 수 없는 이유를 서버에 확인한다. 창을 열 때(아직 받은 답이 없을 때)는 바로,
  // 다 고른 값이 바뀐 뒤에는 조금 기다렸다가 묻는다
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      checkAiRoute(tripId, JSON.parse(checkKey) as ManualAiSettings | null, controller.signal).then(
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
  }, [tripId, checkKey, checkAttempt]);

  // 시각 창이 열려 있으면 Esc는 시각 창이 먼저 닫는다
  const { panelRef, closeButtonRef, onKeyDown } = useDrawerKeyboard({
    open: true,
    onClose,
    onEscape: () => openTime !== null
  });

  // 지금 값으로 받은 확인 결과. 다시 확인하는 동안 확인 줄(문제·제목·체크 색)은 앞 결과(check)를 그대로 보여 준다
  const result = check !== null && check.key === checkKey && check.attempt === checkAttempt ? check : null;
  const problems = check !== null && "problems" in check ? check.problems : [];
  // 시각·페이스를 다 고른 설정으로 확인해 통과했다("null"은 다 고르기 전의 확인)
  const passed = check !== null && check.key !== "null" && "problems" in check && check.problems.length === 0;
  const placeState = passed ? "ok" : "pending";
  const restaurants = dayPlaceNames(places, (place) => place.kind === "restaurant");
  const cafes = dayPlaceNames(places, (place) => place.kind === "cafe");
  const bars = dayPlaceNames(places, (place) => place.kind === "bar");
  // 만들기는 지금 값의 확인이 통과했을 때만
  const canCreate = passed && result !== null && !pending;

  // 다 고른 값을 확인하지 못했다. 그대로 다시 확인할 수 있게 한다
  const checkFailed = complete !== null && result !== null && "error" in result;

  let note: { text: string; tone: string } | null = null;
  if (complete === null) {
    note = { text: "입국·출국 시각과 여행 페이스를 골라 주세요.", tone: "" };
  } else if (result === null) {
    note = { text: "만들 수 있는지 확인하고 있어요…", tone: "" };
  } else if ("error" in result) {
    note = { text: result.error, tone: "is-error" };
  } else if (problems.length > 0) {
    note = {
      text: `${COUNT_WORDS[problems.length] ? `${COUNT_WORDS[problems.length]} 가지` : `${problems.length}가지`}를 고치면 동선을 만들 수 있어요.`,
      tone: "is-warning"
    };
  } else if (lastCredit !== null) {
    note = { text: lastCredit, tone: "" };
  }

  // [다시 확인하기]는 누르면 사라지니 초점을 닫기 버튼으로 옮긴다(다음 Esc·Tab이 창 안에서 이어지게)
  function recheck() {
    closeButtonRef.current!.focus();
    setCheckAttempt((attempt) => attempt + 1);
  }

  function changeTime(field: "entry_time" | "departure_time" | "daily_start_time", value: string) {
    onSettingsChange({ ...settings, [field]: value });
  }

  const airportName = (airport: TripPlacesDocument["arrival_airport"]) => airport?.place_name ?? "공항 미정";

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
              <Sparkles aria-hidden="true" />
              AI로 동선 만들기
            </h2>
            <p>모아 둔 장소로 날짜별 방문 순서와 점심·저녁 자리를 정해요.</p>
          </div>
          <button ref={closeButtonRef} type="button" className="manual-ai-close" aria-label="닫기" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>

        <section className="manual-ai-section" aria-label="시각">
          <p className="manual-ai-section-title">시각</p>
          <ul className="manual-ai-times">
            <TimeRow
              icon={<PlaneLanding />}
              tone="entry"
              label="입국"
              detail={`${tripDates ? formatTripDate(tripDates.entry_date) : "날짜 미정"} · ${airportName(places.arrival_airport)}`}
              value={settings.entry_time}
              startValue="10:00"
              open={openTime === "entry"}
              onToggle={() => setOpenTime(openTime === "entry" ? null : "entry")}
              onClose={() => setOpenTime(null)}
              onChange={(value) => changeTime("entry_time", value)}
            />
            <TimeRow
              icon={<PlaneTakeoff />}
              tone="departure"
              label="출국"
              detail={`${tripDates ? formatTripDate(tripDates.departure_date) : "날짜 미정"} · ${airportName(places.departure_airport)}`}
              value={settings.departure_time}
              startValue="18:00"
              open={openTime === "departure"}
              onToggle={() => setOpenTime(openTime === "departure" ? null : "departure")}
              onClose={() => setOpenTime(null)}
              onChange={(value) => changeTime("departure_time", value)}
            />
            <TimeRow
              icon={<Sun />}
              tone="start"
              label="하루 시작"
              detail="입국 다음 날부터"
              value={settings.daily_start_time}
              startValue="09:00"
              open={openTime === "start"}
              onToggle={() => setOpenTime(openTime === "start" ? null : "start")}
              onClose={() => setOpenTime(null)}
              onChange={(value) => changeTime("daily_start_time", value)}
            />
          </ul>
        </section>

        <section className="manual-ai-section" aria-label="여행 페이스">
          <p className="manual-ai-section-title">여행 페이스</p>
          <div className="trip-option-grid trip-option-grid--pace">
            {PACE_CHOICES.map((choice) => (
              <button
                key={choice.pace}
                type="button"
                className={`trip-option-card ${settings.pace === choice.pace ? "active" : ""}`.trim()}
                aria-pressed={settings.pace === choice.pace}
                onClick={() => onSettingsChange({ ...settings, pace: choice.pace })}
              >
                <strong>{choice.title}</strong>
                <span>{choice.detail}</span>
              </button>
            ))}
          </div>
        </section>

        {/* 첫 확인 답이 오기 전에는 그리지 않는다(확인하지 않은 목록이 잠깐 보였다가 바뀌지 않게) */}
        {check !== null ? (
          <div className="manual-ai-checks">
            <p className="manual-ai-section-title">
              {problems.length > 0 ? "아래를 고쳐야 만들 수 있어요" : passed ? "만들기 전에 확인했어요" : "만들면 이렇게 해요"}
            </p>
            <ul>
              {problems.length > 0 ? (
                problems.map((problem) => {
                  // 날짜를 정하기 전에는 [날짜 정하기]가 같은 날짜 칸을 열어, 일수를 줄이는 버튼을 또 두지 않는다
                  const fixLabel =
                    problem.kind === "too_many_days" && tripDates === null ? undefined : FIX_LABELS[problem.kind];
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
                  {places.hotel ? (
                    <CheckRow state={placeState}>
                      <b>숙소</b> · {places.hotel.place_name}
                    </CheckRow>
                  ) : null}
                  {restaurants ? (
                    <CheckRow state={placeState}>
                      <b>고른 식당</b> · {restaurants}
                      <span className="manual-ai-check-sub">그대로 두고, 언제 어디서 먹을지는 AI가 정해요.</span>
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
                  <CheckRow state="info">동선 페이지에서 직접 정한 순서는 AI가 만든 동선으로 바뀌어요.</CheckRow>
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
            <button type="button" className="trip-primary-button" disabled={!canCreate} onClick={() => onCreate(complete!)}>
              동선 만들기
            </button>
          </div>
        </div>
      </section>
    </div>,
    document.body
  );
}
