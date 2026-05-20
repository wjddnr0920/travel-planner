import { Fragment, type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  CalendarDays,
  Check,
  ChevronRight,
  Compass,
  Gauge,
  MapPin,
  Plus,
  Sparkles,
  X
} from "lucide-react";
import { useLocation } from "react-router-dom";

import JapanDestinationPicker from "../components/JapanDestinationPicker";
import { DURATION_OPTIONS, PACE_OPTIONS, STYLE_OPTIONS, dedupe, parsePlaces } from "../lib/plannerHelpers";
import type { TripFormRequest } from "../types";

type TripInfoStage = "destination" | "prefecture" | "details";
const TRIP_INFO_STEPS: Array<{ stage: TripInfoStage; label: string }> = [
  { stage: "destination", label: "권역 선택" },
  { stage: "prefecture", label: "도도부현 선택" },
  { stage: "details", label: "여행 정보 입력" }
];
const STYLE_OPTION_DESCRIPTIONS: Record<string, string> = {
  "도심 위주": "도시의 명소와 번화가 중심",
  "균형 있게": "도시와 근교를 적절히",
  "근교 위주": "자연과 한적한 곳 중심"
};
const PACE_OPTION_DESCRIPTIONS: Record<string, string> = {
  "빼곡한 일정 선호": "많은 곳을 효율적으로",
  "여유로운 일정 선호": "느긋하게 깊이 있게"
};

export interface TripInfoPageProps {
  form: TripFormRequest;
  isLoading: boolean;
  onChangeForm: (next: TripFormRequest) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  statusMessage: string | null;
  onStartManualPlan: () => void;
}

export default function TripInfoPage({
  form,
  isLoading,
  onChangeForm,
  onSubmit,
  statusMessage,
  onStartManualPlan
}: TripInfoPageProps) {
  const location = useLocation();
  const requestedStage = (location.state as { stage?: TripInfoStage } | null)?.stage;
  const [desiredPlaceInput, setDesiredPlaceInput] = useState("");
  const [stage, setStage] = useState<TripInfoStage>(() => {
    if (requestedStage === "destination") {
      return "destination";
    }
    if (requestedStage === "details") {
      return "details";
    }
    return form.destination.trim() ? "prefecture" : "destination";
  });
  const previousStageRef = useRef<TripInfoStage>(stage);
  const currentStepIndex = TRIP_INFO_STEPS.findIndex((item) => item.stage === stage);
  const isDraftReady = useMemo(
    () => Boolean(form.duration.trim()) && form.styles.length > 0 && Boolean(form.pace.trim()),
    [form.duration, form.pace, form.styles]
  );

  useEffect(() => {
    if (requestedStage === "destination" || requestedStage === "prefecture" || requestedStage === "details") {
      setStage(requestedStage);
    }
  }, [requestedStage]);

  useEffect(() => {
    if (!form.destination.trim()) {
      setStage("destination");
    }
  }, [form.destination]);

  function toggleStyle(style: string) {
    const selected = form.styles.includes(style) ? [] : [style];
    onChangeForm({ ...form, styles: selected });
  }

  function addDesiredPlaces() {
    const nextPlaces = parsePlaces(desiredPlaceInput);
    if (nextPlaces.length === 0) {
      return;
    }
    onChangeForm({
      ...form,
      desired_places: dedupe([...form.desired_places, ...nextPlaces])
    });
    setDesiredPlaceInput("");
  }

  function removeDesiredPlace(place: string) {
    onChangeForm({
      ...form,
      desired_places: form.desired_places.filter((item) => item !== place)
    });
  }

  function handleDesiredPlaceKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    addDesiredPlaces();
  }

  function resetDetailFieldsIfNeeded() {
    const hasDetailValues =
      Boolean(form.duration.trim()) ||
      form.styles.length > 0 ||
      Boolean(form.pace.trim()) ||
      form.desired_places.length > 0 ||
      Boolean((form.hotel ?? "").trim());
    setDesiredPlaceInput("");
    if (!hasDetailValues) {
      return;
    }
    onChangeForm({
      ...form,
      duration: "",
      styles: [],
      pace: "",
      desired_places: [],
      hotel: ""
    });
  }

  useEffect(() => {
    const previousStage = previousStageRef.current;
    if (previousStage === "details" && stage !== "details") {
      resetDetailFieldsIfNeeded();
    }
    previousStageRef.current = stage;
  }, [form, onChangeForm, stage]);

  return (
    <main className="page-stack">
      <section className="panel form-panel single-panel trip-info-panel">
        <div className="panel-head">
          <p className="section-label">Trip Brief</p>
          <h2>{stage === "details" ? "여행 기본 정보" : "여행지 선택"}</h2>
        </div>

        <form className={`trip-form ${stage === "details" ? "trip-form--details" : ""}`.trim()} onSubmit={onSubmit}>
          <div className="trip-stepper" aria-label="여행 준비 단계">
            <div className="trip-stepper-track">
              {TRIP_INFO_STEPS.map((tripStep, index) => {
                const isCompleted = index < currentStepIndex;
                const isActive = index === currentStepIndex;
                return (
                  <Fragment key={tripStep.stage}>
                    <div
                      className={`trip-stepper-item ${isCompleted ? "is-completed" : ""} ${isActive ? "is-active" : ""}`.trim()}
                    >
                      <span className="trip-stepper-index">
                        {isCompleted ? <Check className="trip-stepper-check-icon" aria-hidden="true" /> : index + 1}
                      </span>
                      <span className="trip-stepper-label">{tripStep.label}</span>
                    </div>
                    {index < TRIP_INFO_STEPS.length - 1 ? (
                      <span
                        className={`trip-stepper-divider ${index < currentStepIndex ? "trip-stepper-divider--filled" : ""}`}
                        aria-hidden="true"
                      />
                    ) : null}
                  </Fragment>
                );
              })}
            </div>
            <p className="trip-stepper-progress">
              Step {currentStepIndex + 1} / {TRIP_INFO_STEPS.length}
            </p>
          </div>

          {stage === "destination" ? (
            <div className="trip-form-field trip-form-field--destination">
              <JapanDestinationPicker
                value={form.destination}
                onChange={(destination) => onChangeForm({ ...form, destination })}
                mode="region"
                onProceedToPrefectureStep={() => setStage("prefecture")}
              />
            </div>
          ) : null}

          {stage === "prefecture" ? (
            <div className="trip-form-field trip-form-field--destination">
              <JapanDestinationPicker
                value={form.destination}
                onChange={(destination) => onChangeForm({ ...form, destination })}
                mode="prefecture"
                onBackToRegionStep={() => setStage("destination")}
                onProceedToDetailsStep={() => setStage("details")}
                onStartManualPlan={onStartManualPlan}
              />
            </div>
          ) : null}

          {stage === "details" ? (
            <>
              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <MapPin className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">선택한 여행지</p>
                </div>
                <div className="trip-destination-row">
                  <div className="trip-destination-pill">
                    <p className="trip-destination-pill-text">{form.destination}</p>
                  </div>
                  <button type="button" className="trip-info-change-button" onClick={() => setStage("prefecture")}>
                    도도부현 다시 선택
                  </button>
                </div>
              </section>

              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <CalendarDays className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">여행 기간</p>
                </div>
                <div className="trip-duration-grid">
                  {DURATION_OPTIONS.map((duration) => (
                    <button
                      key={duration}
                      type="button"
                      className={`trip-duration-chip ${form.duration === duration ? "active" : ""}`}
                      onClick={() => onChangeForm({ ...form, duration })}
                    >
                      {duration}
                    </button>
                  ))}
                </div>
              </section>

              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <Compass className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">원하는 장소</p>
                  <span className="trip-info-section-optional">선택사항</span>
                </div>
                <div className="trip-place-input-row">
                  <input
                    value={desiredPlaceInput}
                    onChange={(event) => setDesiredPlaceInput(event.target.value)}
                    onKeyDown={handleDesiredPlaceKeyDown}
                    placeholder="방문하고 싶은 장소를 입력하세요"
                  />
                  <button
                    type="button"
                    className="trip-place-add-button"
                    onClick={addDesiredPlaces}
                    aria-label="원하는 장소 추가"
                  >
                    <Plus className="trip-place-add-icon" aria-hidden="true" />
                  </button>
                </div>
                {form.desired_places.length > 0 ? (
                  <div className="trip-place-tags">
                    {form.desired_places.map((place) => (
                      <button
                        key={place}
                        type="button"
                        className="trip-place-tag"
                        onClick={() => removeDesiredPlace(place)}
                        aria-label={`${place} 제거`}
                      >
                        <span>{place}</span>
                        <X className="trip-place-tag-remove" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                ) : null}
                <p className="trip-info-section-help">여러 장소를 추가할 수 있습니다. 입력 후 Enter 또는 + 버튼을 누르세요.</p>
              </section>

              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <Building2 className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">숙소</p>
                  <span className="trip-info-section-optional">선택사항</span>
                </div>
                <input
                  value={form.hotel ?? ""}
                  onChange={(event) => onChangeForm({ ...form, hotel: event.target.value })}
                  placeholder="예약한 숙소명을 입력하세요"
                />
                <p className="trip-info-section-help">숙소가 정해져 있다면 입력해 주세요. 일정에 반영됩니다.</p>
              </section>

              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <Sparkles className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">여행 스타일</p>
                </div>
                <div className="trip-option-grid trip-option-grid--style">
                  {STYLE_OPTIONS.map((style) => {
                    const active = form.styles.includes(style);
                    return (
                      <button
                        key={style}
                        type="button"
                        className={`trip-option-card ${active ? "active" : ""}`}
                        onClick={() => toggleStyle(style)}
                      >
                        <strong>{style}</strong>
                        <span>{STYLE_OPTION_DESCRIPTIONS[style] ?? ""}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <Gauge className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">일정 밀도</p>
                </div>
                <div className="trip-option-grid trip-option-grid--pace">
                  {PACE_OPTIONS.map((pace) => (
                    <button
                      key={pace}
                      type="button"
                      className={`trip-option-card ${form.pace === pace ? "active" : ""}`}
                      onClick={() => onChangeForm({ ...form, pace })}
                    >
                      <strong>{pace}</strong>
                      <span>{PACE_OPTION_DESCRIPTIONS[pace] ?? ""}</span>
                    </button>
                  ))}
                </div>
              </section>

              <div className="trip-submit-panel">
                <button type="submit" className="trip-submit-button" disabled={isLoading || !isDraftReady}>
                  <Sparkles className="trip-submit-button-icon" aria-hidden="true" />
                  <span>{isLoading ? "AI 추천 코스 생성 중..." : "AI 추천 코스 생성하기"}</span>
                  <ChevronRight className="trip-submit-button-arrow" aria-hidden="true" />
                </button>
                {!isDraftReady ? <p className="trip-submit-guide">여행 기간, 여행 스타일, 일정 밀도를 선택해 주세요</p> : null}
              </div>
            </>
          ) : null}
        </form>

        {statusMessage ? <p className="status-message inline">{statusMessage}</p> : null}
      </section>
    </main>
  );
}
