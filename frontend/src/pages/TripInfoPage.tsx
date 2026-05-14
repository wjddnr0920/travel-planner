import { type FormEvent, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

import mapIcon from "../assets/map.svg";
import sparklingIcon from "../assets/sparkling.svg";
import JapanDestinationPicker from "../components/JapanDestinationPicker";
import { PACE_OPTIONS, STYLE_OPTIONS, parsePlaces } from "../lib/plannerHelpers";
import type { TripFormRequest } from "../types";

type TripInfoStage = "destination" | "prefecture" | "details";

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
    const selected = form.styles.includes(style)
      ? form.styles.filter((item) => item !== style)
      : [...form.styles, style];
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
          {stage === "destination" ? (
            <>
              <div className="trip-destination-meta">
                <p className="trip-destination-count">{"\uc77c\ubcf8 \uc804\uc5ed 8\uac1c \uad8c\uc5ed"}</p>
              </div>
              <div className="trip-stepper" aria-label="여행지 선택 단계">
                <div className="trip-stepper-track">
                  <div className="trip-stepper-item is-active">
                    <span className="trip-stepper-index">1</span>
                    <span className="trip-stepper-label">권역 선택</span>
                  </div>
                  <span className="trip-stepper-divider" aria-hidden="true" />
                  <div className="trip-stepper-item">
                    <span className="trip-stepper-index">2</span>
                    <span className="trip-stepper-label">도도부현 선택</span>
                  </div>
                </div>
                <p className="trip-stepper-progress">Step 1 / 2</p>
              </div>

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
              <div className="trip-stepper" aria-label="여행지 선택 단계">
                <div className="trip-stepper-track">
                  <div className="trip-stepper-item is-completed">
                    <span className="trip-stepper-index">✓</span>
                    <span className="trip-stepper-label">권역 선택</span>
                  </div>
                  <span className="trip-stepper-divider" aria-hidden="true" />
                  <div className="trip-stepper-item is-active">
                    <span className="trip-stepper-index">2</span>
                    <span className="trip-stepper-label">도도부현 선택</span>
                  </div>
                </div>
                <p className="trip-stepper-progress">Step 2 / 2</p>
              </div>

              <div className="trip-form-field trip-form-field--destination">
                <JapanDestinationPicker
                  value={form.destination}
                  onChange={(destination) => onChangeForm({ ...form, destination })}
                  mode="prefecture"
                  onBackToRegionStep={() => setStage("destination")}
                />
              </div>

              <section className="trip-next-panel" aria-label="다음 단계 안내">
                <div className="trip-next-copy">
                  <p className="trip-next-title">어디로 갈지 고민되시나요?</p>
                  <p className="trip-next-description">각 권역의 특징을 참고하여 나에게 맞는 여행지를 선택해보세요.</p>
                </div>
                <div className="trip-next-actions">
                  <button
                    type="button"
                    className="trip-next-button secondary-button"
                    disabled={!form.destination.trim()}
                    onClick={onStartManualPlan}
                  >
                    <img className="trip-next-button-icon" src={mapIcon} alt="" aria-hidden="true" />
                    <span>직접 일정 만들기</span>
                  </button>
                  <button
                    type="button"
                    className="trip-next-button secondary-button"
                    disabled={!form.destination.trim()}
                    onClick={() => setStage("details")}
                  >
                    <img className="trip-next-button-icon" src={sparklingIcon} alt="" aria-hidden="true" />
                    <span>AI 추천 코스 보기</span>
                  </button>
                </div>
              </section>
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

              <label>
                여행 기간
                <input
                  value={form.duration}
                  onChange={(event) => onChangeForm({ ...form, duration: event.target.value })}
                  placeholder="예: 3박 4일"
                  required
                />
              </label>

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
