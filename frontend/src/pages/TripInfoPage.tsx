import { type FormEvent, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

import mapIcon from "../assets/map.svg";
import sparklingIcon from "../assets/sparkling.svg";
import JapanDestinationPicker from "../components/JapanDestinationPicker";
import { PACE_OPTIONS, STYLE_OPTIONS, parsePlaces } from "../lib/plannerHelpers";
import type { TripFormRequest } from "../types";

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
  const requestedStage = (location.state as { stage?: "destination" | "details" } | null)?.stage;
  const desiredPlacesInput = form.desired_places.join(", ");
  const [stage, setStage] = useState<"destination" | "details">(() =>
    requestedStage === "destination" ? "destination" : form.destination.trim() ? "details" : "destination"
  );

  useEffect(() => {
    if (requestedStage === "destination") {
      setStage("destination");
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
          <h2>{stage === "destination" ? "여행지 선택" : "여행 기본 정보"}</h2>
        </div>

        <form className="trip-form" onSubmit={onSubmit}>
          {stage === "destination" ? (
            <>
              <div className="trip-form-field">
                <p className="input-title">여행지</p>
                <JapanDestinationPicker
                  value={form.destination}
                  onChange={(destination) => onChangeForm({ ...form, destination })}
                />
              </div>
              <section className="trip-next-panel" aria-label="다음 단계 안내">
                <div className="trip-next-copy">
                  <p className="trip-next-title">어디로 갈지 고민되시나요?</p>
                  <p className="trip-next-description">인기 여행지와 추천 코스를 확인해 보세요.</p>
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
          ) : (
            <>
              <div className="destination-summary-card">
                <div>
                  <p className="destination-summary-label">선택된 여행지</p>
                  <p className="destination-summary-value is-selected">{form.destination}</p>
                </div>
                <button type="button" className="secondary-button" onClick={() => setStage("destination")}>
                  여행지 다시 선택
                </button>
              </div>

              <label>
                여행 기간
                <input
                  value={form.duration}
                  onChange={(event) => onChangeForm({ ...form, duration: event.target.value })}
                  placeholder="예: 3박4일"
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
          )}
        </form>

        {statusMessage ? <p className="status-message inline">{statusMessage}</p> : null}
      </section>
    </main>
  );
}
