import { Fragment, type FormEvent, useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useLocation } from "react-router-dom";

import JapanDestinationPicker from "../components/JapanDestinationPicker";
import { DURATION_OPTIONS, PACE_OPTIONS, STYLE_OPTIONS, parsePlaces } from "../lib/plannerHelpers";
import type { TripFormRequest } from "../types";

type TripInfoStage = "destination" | "prefecture" | "details";
const TRIP_INFO_STEPS: Array<{ stage: TripInfoStage; label: string }> = [
  { stage: "destination", label: "권역 선택" },
  { stage: "prefecture", label: "도도부현 선택" },
  { stage: "details", label: "여행 정보 입력" }
];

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
  const desiredPlacesInput = form.desired_places.join(", ");
  const [stage, setStage] = useState<TripInfoStage>(() => {
    if (requestedStage === "destination") {
      return "destination";
    }
    if (requestedStage === "details") {
      return "details";
    }
    return form.destination.trim() ? "prefecture" : "destination";
  });
  const currentStepIndex = TRIP_INFO_STEPS.findIndex((item) => item.stage === stage);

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

  return (
    <main className="page-stack">
      <section className="panel form-panel single-panel trip-info-panel">
        <div className="panel-head">
          <p className="section-label">Trip Brief</p>
          <h2>{stage === "details" ? "여행 기본 정보" : "여행지 선택"}</h2>
        </div>

        <form className="trip-form" onSubmit={onSubmit}>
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
            <>
              <div className="trip-form-field trip-form-field--destination">
                <JapanDestinationPicker
                  value={form.destination}
                  onChange={(destination) => onChangeForm({ ...form, destination })}
                  mode="region"
                  onProceedToPrefectureStep={() => setStage("prefecture")}
                />
              </div>
            </>
          ) : null}

          {stage === "prefecture" ? (
            <>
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
            </>
          ) : null}

          {stage === "details" ? (
            <>
              <div className="destination-summary-card">
                <div>
                  <p className="destination-summary-label">선택한 여행지</p>
                  <p className="destination-summary-value is-selected">{form.destination}</p>
                </div>
                <button type="button" className="secondary-button" onClick={() => setStage("prefecture")}>
                  도도부현 다시 선택
                </button>
              </div>

              <div>
                <p className="input-title">여행 기간</p>
                <div className="chip-wrap">
                  {DURATION_OPTIONS.map((duration) => (
                    <button
                      key={duration}
                      type="button"
                      className={`chip ${form.duration === duration ? "active" : ""}`}
                      onClick={() => onChangeForm({ ...form, duration })}
                    >
                      {duration}
                    </button>
                  ))}
                </div>
              </div>

              <label>
                원하는 장소 (쉼표로 구분)
                <textarea
                  value={desiredPlacesInput}
                  onChange={(event) => onChangeForm({ ...form, desired_places: parsePlaces(event.target.value) })}
                  placeholder="오사카성, 도톤보리, 우메다 스카이 빌딩"
                />
              </label>

              <label>
                숙소 (선택)
                <input
                  value={form.hotel ?? ""}
                  onChange={(event) => onChangeForm({ ...form, hotel: event.target.value })}
                  placeholder="예: 난바역 근처 호텔"
                />
              </label>

              <div>
                <p className="input-title">여행 스타일</p>
                <div className="chip-wrap">
                  {STYLE_OPTIONS.map((style) => {
                    const active = form.styles.includes(style);
                    return (
                      <button
                        key={style}
                        type="button"
                        className={`chip ${active ? "active" : ""}`}
                        onClick={() => toggleStyle(style)}
                      >
                        {style}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="input-title">일정 밀도</p>
                <div className="pace-wrap">
                  {PACE_OPTIONS.map((pace) => (
                    <button
                      key={pace}
                      type="button"
                      className={`pace ${form.pace === pace ? "active" : ""}`}
                      onClick={() => onChangeForm({ ...form, pace })}
                    >
                      {pace}
                    </button>
                  ))}
                </div>
              </div>

              <button type="submit" className="primary-button" disabled={isLoading}>
                {isLoading ? "생성 중..." : "일정 초안 생성"}
              </button>
            </>
          ) : null}
        </form>

        {statusMessage ? <p className="status-message inline">{statusMessage}</p> : null}
      </section>
    </main>
  );
}

