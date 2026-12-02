import { Fragment, useEffect, useState } from "react";
import {
  Building2,
  CalendarDays,
  Check,
  ChevronRight,
  Compass,
  Gauge,
  MapPin,
  PenLine,
  Plane,
  Sparkles,
  X
} from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { checkTripDays, createManualTrip, createTrip, listAirportDirectory } from "../api";
import AirportPickerDrawer, { type AirportOption, type AirportSelectionTarget } from "../components/AirportPickerDrawer";
import JapanDestinationPicker from "../components/JapanDestinationPicker";
import PlaceAutocompleteInput from "../components/PlaceAutocompleteInput";
import {
  HOTEL_PLACE_TYPES,
  PACE_OPTIONS,
  PACE_VALUE_BY_OPTION,
  STYLE_OPTIONS,
  STYLE_VALUE_BY_OPTION,
  toAirportOptions
} from "../lib/plannerHelpers";
import { PLACE_LOAD_ERROR, toSelectedPlace, type AutocompletePlace } from "../lib/selectedPlace";
import { formatClock, formatTripDate, formatTripLength } from "../lib/tripFormat";
import type { ManualTripCreateRequest, SelectedPlace, TripCreateRequest, TripDay, TripFormRequest } from "../types";

type TripInfoStage = "destination" | "prefecture" | "details";
// 세부 정보 단계의 모양: AI 추천 코스(ai) 또는 직접 일정 만들기(manual)
type PlanMode = "ai" | "manual";
const TRIP_INFO_STEPS: Array<{ stage: TripInfoStage; label: string }> = [
  { stage: "destination", label: "지방 선택" },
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
const AIRPORT_TARGET_LABELS: Record<AirportSelectionTarget, string> = {
  arrival: "입국 공항",
  departure: "출국 공항"
};

// 날짜·시각 입력이 멈춘 뒤 일차 판정을 요청하기까지 기다리는 시간(ms)
const TRIP_DAYS_CHECK_DELAY_MS = 400;

// 세부 정보 단계의 입력. 날짜는 YYYY-MM-DD, 시각은 HH:MM(일본 현지)
interface TripDetails {
  entryDate: string;
  entryTime: string;
  departureDate: string;
  departureTime: string;
  dailyStartTime: string;
  dailyEndTime: string;
  visitPlaces: SelectedPlace[];
  reservedHotel: SelectedPlace | null;
  airports: Record<AirportSelectionTarget, AirportOption | null>;
  styleOption: string;
  paceOption: string;
}

const INITIAL_DETAILS: TripDetails = {
  entryDate: "",
  entryTime: "",
  departureDate: "",
  departureTime: "",
  dailyStartTime: "09:00",
  dailyEndTime: "21:00",
  visitPlaces: [],
  reservedHotel: null,
  airports: { arrival: null, departure: null },
  styleOption: "",
  paceOption: ""
};

// 일차 판정: 날짜·시각 입력 전, 확인 중, 판정 완료, 입력 오류
type TripDaysCheck =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ready"; days: TripDay[] }
  | { status: "error"; message: string };

// 이동만 하는 날은 입국일이면 공항 → 숙소, 출국일이면 숙소 → 공항만 이동한다
function describeTripDay(day: TripDay, dayCount: number, details: TripDetails): string {
  const isFirstDay = day.day === 1;

  if (day.move_only) {
    return isFirstDay
      ? `${details.entryTime} 입국 · 공항 → 숙소 이동만 해요`
      : `${details.departureTime} 출국 · 숙소 → 공항 이동만 해요`;
  }

  const notes = [`${formatClock(day.start_at)}~${formatClock(day.end_by)}`];
  if (isFirstDay) {
    notes.push("공항에서 출발");
  }
  if (day.day === dayCount) {
    notes.push("공항 도착 마감");
  }
  return notes.join(" · ");
}

function buildTripRequest(prefecture: string, details: TripDetails): TripCreateRequest {
  return {
    entry_date: details.entryDate,
    entry_time: details.entryTime,
    departure_date: details.departureDate,
    departure_time: details.departureTime,
    daily_start_time: details.dailyStartTime,
    daily_end_time: details.dailyEndTime,
    prefecture,
    pace: PACE_VALUE_BY_OPTION[details.paceOption],
    style: STYLE_VALUE_BY_OPTION[details.styleOption],
    visit_places: details.visitPlaces,
    reserved_hotel: details.reservedHotel,
    entry_airport_code: details.airports.arrival?.code ?? null,
    departure_airport_code: details.airports.departure?.code ?? null
  };
}

// 직접 일정은 기간·지역과 숙소·공항만 보낸다. 숙소·공항은 만들기 전에 고르게 한다
function buildManualTripRequest(
  prefecture: string,
  details: TripDetails,
  hotel: SelectedPlace,
  airports: Record<AirportSelectionTarget, AirportOption>
): ManualTripCreateRequest {
  return {
    entry_date: details.entryDate,
    entry_time: details.entryTime,
    departure_date: details.departureDate,
    departure_time: details.departureTime,
    daily_start_time: details.dailyStartTime,
    daily_end_time: details.dailyEndTime,
    prefecture,
    hotel,
    entry_airport_code: airports.arrival.code,
    departure_airport_code: airports.departure.code
  };
}

export interface TripInfoPageProps {
  form: TripFormRequest;
  onChangeForm: (next: TripFormRequest) => void;
  statusMessage: string | null;
}

export default function TripInfoPage({ form, onChangeForm, statusMessage }: TripInfoPageProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const requestedStage = (location.state as { stage?: TripInfoStage } | null)?.stage;
  const [stage, setStage] = useState<TripInfoStage>(() => {
    if (requestedStage === "destination") {
      return "destination";
    }
    if (requestedStage === "details") {
      return "details";
    }
    return form.destination.trim() ? "prefecture" : "destination";
  });
  const [planMode, setPlanMode] = useState<PlanMode>("ai");
  const [details, setDetails] = useState<TripDetails>(INITIAL_DETAILS);
  const [tripDaysCheck, setTripDaysCheck] = useState<TripDaysCheck>({ status: "idle" });
  const [visitPlaceError, setVisitPlaceError] = useState<string | null>(null);
  const [hotelError, setHotelError] = useState<string | null>(null);
  const [airportTarget, setAirportTarget] = useState<AirportSelectionTarget | null>(null);
  const [airportOptions, setAirportOptions] = useState<AirportOption[]>([]);
  const [airportOptionsDestination, setAirportOptionsDestination] = useState<string | null>(null);
  const [isAirportLoading, setIsAirportLoading] = useState(false);
  const [airportLoadError, setAirportLoadError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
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

  // 원하는 장소·숙소·공항은 여행 지역에 따라 달라서 도도부현이 바뀌면 비운다. 날짜·스타일·일정 밀도는 그대로 둔다
  useEffect(() => {
    setDetails((previous) => ({
      ...previous,
      visitPlaces: [],
      reservedHotel: null,
      airports: { arrival: null, departure: null }
    }));
  }, [form.destination]);

  // 날짜·시각이 모두 채워지면 일차별 활동 가능 시간과 이동만 하는 날을 판정한다
  const { entryDate, entryTime, departureDate, departureTime, dailyStartTime, dailyEndTime } = details;
  useEffect(() => {
    if (![entryDate, entryTime, departureDate, departureTime, dailyStartTime, dailyEndTime].every(Boolean)) {
      setTripDaysCheck({ status: "idle" });
      return;
    }

    const controller = new AbortController();
    setTripDaysCheck({ status: "checking" });
    const timer = window.setTimeout(() => {
      checkTripDays(
        {
          entry_date: entryDate,
          entry_time: entryTime,
          departure_date: departureDate,
          departure_time: departureTime,
          daily_start_time: dailyStartTime,
          daily_end_time: dailyEndTime
        },
        controller.signal
      )
        .then((days) => setTripDaysCheck({ status: "ready", days }))
        .catch((error: unknown) => {
          if (controller.signal.aborted) {
            return;
          }
          setTripDaysCheck({
            status: "error",
            message: error instanceof Error ? error.message : "여행 기간을 확인하지 못했어요."
          });
        });
    }, TRIP_DAYS_CHECK_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [entryDate, entryTime, departureDate, departureTime, dailyStartTime, dailyEndTime]);

  // 공항 선택 창을 처음 열 때 공항 목록을 불러온다. 추천 공항은 여행 지역에 따라 달라서 지역이 바뀌면 다시 계산한다
  useEffect(() => {
    if (airportTarget === null || airportOptionsDestination === form.destination) {
      return;
    }

    const controller = new AbortController();
    setIsAirportLoading(true);
    setAirportLoadError(null);
    listAirportDirectory(controller.signal)
      .then((rows) => toAirportOptions(rows, form.destination, controller.signal))
      .then((options) => {
        setAirportOptions(options);
        setAirportOptionsDestination(form.destination);
        setIsAirportLoading(false);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setAirportLoadError(error instanceof Error ? error.message : "공항 목록을 불러오지 못했어요.");
        setIsAirportLoading(false);
      });

    return () => controller.abort();
  }, [airportTarget, airportOptionsDestination, form.destination]);

  function updateDetails(changes: Partial<TripDetails>) {
    setDetails((previous) => ({ ...previous, ...changes }));
  }

  function addVisitPlace(place: AutocompletePlace) {
    const selected = toSelectedPlace(place);
    if (!selected) {
      setVisitPlaceError(PLACE_LOAD_ERROR);
      return;
    }
    setVisitPlaceError(null);
    setDetails((previous) =>
      previous.visitPlaces.some((item) => item.place_id === selected.place_id)
        ? previous
        : { ...previous, visitPlaces: [...previous.visitPlaces, selected] }
    );
  }

  function removeVisitPlace(placeId: string) {
    setDetails((previous) => ({
      ...previous,
      visitPlaces: previous.visitPlaces.filter((item) => item.place_id !== placeId)
    }));
  }

  function selectHotel(place: AutocompletePlace) {
    const selected = toSelectedPlace(place);
    if (!selected) {
      setHotelError(PLACE_LOAD_ERROR);
      return;
    }
    setHotelError(null);
    updateDetails({ reservedHotel: selected });
  }

  function confirmAirport(airport: AirportOption, options: { syncBothAirports: boolean }) {
    // 선택 창은 공항 종류를 정해 열 때만 보인다
    if (airportTarget === null) {
      return;
    }
    const otherTarget: AirportSelectionTarget = airportTarget === "arrival" ? "departure" : "arrival";
    setDetails((previous) => ({
      ...previous,
      airports: {
        ...previous.airports,
        [airportTarget]: airport,
        ...(options.syncBothAirports ? { [otherTarget]: airport } : {})
      }
    }));
    setAirportTarget(null);
  }

  const hasAnyAirport = details.airports.arrival !== null || details.airports.departure !== null;
  const hasBothAirports = details.airports.arrival !== null && details.airports.departure !== null;

  // 생성 버튼 아래에 안내할 남은 항목. 직접 일정은 숙소와 입국·출국 공항을 꼭 골라야 한다
  const missingItems = (
    planMode === "manual"
      ? [
          tripDaysCheck.status !== "ready" ? "입국·출국 날짜와 시각" : null,
          details.reservedHotel ? null : "숙소",
          details.airports.arrival ? null : "입국 공항",
          details.airports.departure ? null : "출국 공항"
        ]
      : [
          tripDaysCheck.status !== "ready" ? "입국·출국 날짜와 시각" : null,
          hasAnyAirport && !hasBothAirports ? (details.airports.arrival ? "출국 공항" : "입국 공항") : null,
          details.styleOption ? null : "여행 스타일",
          details.paceOption ? null : "일정 밀도"
        ]
  ).filter((item): item is string => item !== null);
  const canCreate = missingItems.length === 0 && !isSubmitting;

  // 생성은 버튼으로만 한다. 자동완성 입력칸의 Enter가 폼 제출로 이어져 생성 요청이 나가지 않게 한다
  async function handleCreate() {
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      // 직접 일정은 남은 항목이 없을 때(숙소·공항을 모두 고른 뒤)만 만들 수 있다
      const { trip } = await (planMode === "manual"
        ? createManualTrip(
            buildManualTripRequest(form.destination, details, details.reservedHotel!, {
              arrival: details.airports.arrival!,
              departure: details.airports.departure!
            })
          )
        : createTrip(buildTripRequest(form.destination, details)));
      navigate(`/trips/${trip.id}`);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "여행을 만들지 못했어요.");
      setIsSubmitting(false);
    }
  }

  return (
    <main className="page-stack">
      <section className="panel form-panel single-panel trip-info-panel">
        <div className="panel-head">
          <p className="section-label">Trip Brief</p>
          <h2>{stage !== "details" ? "여행지 선택" : planMode === "manual" ? "직접 일정 기본 정보" : "여행 기본 정보"}</h2>
        </div>

        <form
          className={`trip-form ${stage === "details" ? "trip-form--details" : ""}`.trim()}
          onSubmit={(event) => event.preventDefault()}
        >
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
                onProceedToDetailsStep={() => {
                  setPlanMode("ai");
                  setStage("details");
                }}
                onStartManualPlan={() => {
                  setPlanMode("manual");
                  setStage("details");
                }}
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
                  <p className="trip-info-section-title">여행 일정</p>
                </div>
                <div className="trip-period-grid">
                  <div className="trip-period-field">
                    <span className="trip-period-label">입국</span>
                    <div className="trip-period-inputs">
                      <input
                        type="date"
                        value={details.entryDate}
                        onChange={(event) => updateDetails({ entryDate: event.target.value })}
                        aria-label="입국 날짜"
                      />
                      <input
                        type="time"
                        value={details.entryTime}
                        onChange={(event) => updateDetails({ entryTime: event.target.value })}
                        aria-label="입국 시각"
                      />
                    </div>
                  </div>
                  <div className="trip-period-field">
                    <span className="trip-period-label">출국</span>
                    <div className="trip-period-inputs">
                      <input
                        type="date"
                        value={details.departureDate}
                        onChange={(event) => updateDetails({ departureDate: event.target.value })}
                        aria-label="출국 날짜"
                      />
                      <input
                        type="time"
                        value={details.departureTime}
                        onChange={(event) => updateDetails({ departureTime: event.target.value })}
                        aria-label="출국 시각"
                      />
                    </div>
                  </div>
                  <div className="trip-period-field">
                    <span className="trip-period-label">하루 활동</span>
                    <div className="trip-period-inputs">
                      <input
                        type="time"
                        value={details.dailyStartTime}
                        onChange={(event) => updateDetails({ dailyStartTime: event.target.value })}
                        aria-label="하루 일정 시작 시각"
                      />
                      <input
                        type="time"
                        value={details.dailyEndTime}
                        onChange={(event) => updateDetails({ dailyEndTime: event.target.value })}
                        aria-label="하루 일정 종료 시각"
                      />
                    </div>
                  </div>
                </div>

                {tripDaysCheck.status === "checking" ? (
                  <p className="trip-days-status">여행 기간을 확인하고 있어요...</p>
                ) : null}
                {tripDaysCheck.status === "error" ? (
                  <p className="trip-days-status is-error">{tripDaysCheck.message}</p>
                ) : null}
                {tripDaysCheck.status === "ready" ? (
                  <div className="trip-days-summary">
                    <p className="trip-days-length">{formatTripLength(tripDaysCheck.days.length)}</p>
                    <ul className="trip-days-list">
                      {tripDaysCheck.days.map((day) => (
                        <li key={day.day} className={`trip-days-item ${day.move_only ? "is-move-only" : ""}`.trim()}>
                          <span className="trip-days-label">
                            {day.day}일차 {formatTripDate(day.travel_date)}
                          </span>
                          <span className="trip-days-detail">
                            {describeTripDay(day, tripDaysCheck.days.length, details)}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {tripDaysCheck.days.some((day) => day.move_only) ? (
                      <p className="trip-days-note">이동만 하는 날은 관광과 식사 없이 공항과 숙소 사이만 이동해요.</p>
                    ) : null}
                  </div>
                ) : null}
                <p className="trip-info-section-help">
                  시각은 일본 현지 시각이에요. 입국일과 출국일은 공항 이동과 수속 시간을 빼고 일정을 짜요.
                </p>
              </section>

              {/* 직접 일정은 관광지를 장소 화면에서 직접 넣는다 */}
              {planMode === "ai" ? (
                <section className="trip-info-section">
                  <div className="trip-info-section-head">
                    <span className="trip-info-section-icon" aria-hidden="true">
                      <Compass className="trip-info-section-icon-svg" />
                    </span>
                    <p className="trip-info-section-title">원하는 장소</p>
                    <span className="trip-info-section-optional">선택사항</span>
                  </div>
                  <PlaceAutocompleteInput
                    className="place-autocomplete-shell--trip"
                    locationBiasQuery={form.destination}
                    placeholder="가고 싶은 장소를 검색해서 고르세요"
                    onSelectPlace={addVisitPlace}
                  />
                  {visitPlaceError ? <p className="trip-days-status is-error">{visitPlaceError}</p> : null}
                  {details.visitPlaces.length > 0 ? (
                    <div className="trip-place-tags">
                      {details.visitPlaces.map((place) => (
                        <button
                          key={place.place_id}
                          type="button"
                          className="trip-place-tag"
                          onClick={() => removeVisitPlace(place.place_id)}
                          aria-label={`${place.place_name} 빼기`}
                        >
                          <span>{place.place_name}</span>
                          <X className="trip-place-tag-remove" aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <p className="trip-info-section-help">여러 곳을 고를 수 있어요. 고른 장소를 누르면 빠져요.</p>
                </section>
              ) : null}

              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <Building2 className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">숙소</p>
                  {planMode === "ai" ? <span className="trip-info-section-optional">선택사항</span> : null}
                </div>
                {details.reservedHotel ? (
                  <div className="trip-destination-row">
                    <div className="trip-destination-pill">
                      <p className="trip-destination-pill-text">{details.reservedHotel.place_name}</p>
                    </div>
                    <button
                      type="button"
                      className="trip-info-change-button"
                      onClick={() => updateDetails({ reservedHotel: null })}
                    >
                      다시 고르기
                    </button>
                  </div>
                ) : (
                  <PlaceAutocompleteInput
                    className="place-autocomplete-shell--trip"
                    placeTypes={HOTEL_PLACE_TYPES}
                    locationBiasQuery={form.destination}
                    placeholder="예약한 숙소를 검색해서 고르세요"
                    onSelectPlace={selectHotel}
                  />
                )}
                {hotelError ? <p className="trip-days-status is-error">{hotelError}</p> : null}
                <p className="trip-info-section-help">
                  {planMode === "manual"
                    ? "머무를 숙소를 골라 주세요. 장소 화면에서 바꿀 수 있어요."
                    : "숙소를 고르지 않으면 일정에 맞는 숙박 지역의 호텔을 찾아요."}
                </p>
              </section>

              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <Plane className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">공항</p>
                  {planMode === "ai" ? <span className="trip-info-section-optional">선택사항</span> : null}
                </div>
                <div className="trip-airport-row">
                  {(["arrival", "departure"] as const).map((target) => (
                    <button
                      key={target}
                      type="button"
                      className="trip-airport-button"
                      onClick={() => setAirportTarget(target)}
                    >
                      <span className="trip-airport-label">{AIRPORT_TARGET_LABELS[target]}</span>
                      <strong className="trip-airport-name">{details.airports[target]?.nameKo ?? "선택 안 함"}</strong>
                    </button>
                  ))}
                  {hasAnyAirport ? (
                    <button
                      type="button"
                      className="trip-info-change-button"
                      onClick={() => updateDetails({ airports: { arrival: null, departure: null } })}
                    >
                      선택 해제
                    </button>
                  ) : null}
                </div>
                <p className="trip-info-section-help">
                  {planMode === "manual"
                    ? "입국·출국 공항을 모두 골라 주세요."
                    : "고르지 않으면 여행 지역에 맞춰 AI가 정해요. 고를 때는 입국·출국 공항을 모두 골라 주세요."}
                </p>
              </section>

              {/* 여행 스타일과 일정 밀도는 AI가 일정을 짤 때만 쓴다 */}
              {planMode === "ai" ? (
                <>
                  <section className="trip-info-section">
                    <div className="trip-info-section-head">
                      <span className="trip-info-section-icon" aria-hidden="true">
                        <Sparkles className="trip-info-section-icon-svg" />
                      </span>
                      <p className="trip-info-section-title">여행 스타일</p>
                    </div>
                    <div className="trip-option-grid trip-option-grid--style">
                      {STYLE_OPTIONS.map((style) => (
                        <button
                          key={style}
                          type="button"
                          className={`trip-option-card ${details.styleOption === style ? "active" : ""}`}
                          onClick={() => updateDetails({ styleOption: style })}
                        >
                          <strong>{style}</strong>
                          <span>{STYLE_OPTION_DESCRIPTIONS[style] ?? ""}</span>
                        </button>
                      ))}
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
                          className={`trip-option-card ${details.paceOption === pace ? "active" : ""}`}
                          onClick={() => updateDetails({ paceOption: pace })}
                        >
                          <strong>{pace}</strong>
                          <span>{PACE_OPTION_DESCRIPTIONS[pace] ?? ""}</span>
                        </button>
                      ))}
                    </div>
                  </section>
                </>
              ) : null}

              <div className="trip-submit-panel">
                <button type="button" className="trip-submit-button" disabled={!canCreate} onClick={handleCreate}>
                  {planMode === "manual" ? (
                    <PenLine className="trip-submit-button-icon" aria-hidden="true" />
                  ) : (
                    <Sparkles className="trip-submit-button-icon" aria-hidden="true" />
                  )}
                  <span>
                    {isSubmitting
                      ? "여행을 만드는 중..."
                      : planMode === "manual"
                        ? "직접 일정 만들기"
                        : "AI 추천 코스 생성하기"}
                  </span>
                  <ChevronRight className="trip-submit-button-arrow" aria-hidden="true" />
                </button>
                {missingItems.length > 0 ? (
                  <p className="trip-submit-guide">남은 항목: {missingItems.join(", ")}</p>
                ) : null}
                {submitError ? <p className="trip-submit-error">{submitError}</p> : null}
              </div>
            </>
          ) : null}
        </form>

        {statusMessage ? <p className="status-message inline">{statusMessage}</p> : null}
      </section>

      <AirportPickerDrawer
        open={airportTarget !== null}
        target={airportTarget}
        airports={airportOptions}
        loading={isAirportLoading}
        errorMessage={airportLoadError}
        selectedAirportCode={airportTarget ? details.airports[airportTarget]?.code : undefined}
        currentAirportName={airportTarget ? details.airports[airportTarget]?.nameKo ?? "" : ""}
        onClose={() => setAirportTarget(null)}
        onConfirm={confirmAirport}
      />
    </main>
  );
}
