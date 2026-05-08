import { DragEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";

import { createDraftPlan, listAirports } from "./api";
import hotelIcon from "./assets/hotel.svg";
import mapIcon from "./assets/map.svg";
import planeArrivalIcon from "./assets/plane-arrival.svg";
import planeDepartureIcon from "./assets/plane-departure.svg";
import sparklingIcon from "./assets/sparkling.svg";
import AirportPickerDrawer, { type AirportOption, type AirportSelectionTarget } from "./components/AirportPickerDrawer";
import GooglePlanMap from "./components/GooglePlanMap";
import HotelPickerDrawer, { type HotelOption } from "./components/HotelPickerDrawer";
import JapanDestinationPicker from "./components/JapanDestinationPicker";
import PlaceAutocompleteInput from "./components/PlaceAutocompleteInput";
import { usePlaceVisuals } from "./hooks/usePlaceVisuals";
import type {
  AirportDirectoryItem,
  DraftPlanResponse,
  EditableDay,
  PlanRoutePoint,
  PlaceRegistryItem,
  TripFormRequest
} from "./types";

const HERO_IMAGE_URL =
  "https://images.unsplash.com/photo-1519817650390-64a93db51149?auto=format&fit=crop&w=1800&q=80";

const STYLE_OPTIONS = [
  "유명 관광지는 필수",
  "현지 감성 골목 탐방",
  "맛집 중심",
  "자연 풍경",
  "쇼핑 중심",
  "사진 명소"
];

const PACE_OPTIONS = ["빼곡한 일정 선호", "여유로운 일정 선호"];

const DEFAULT_FORM: TripFormRequest = {
  destination: "",
  duration: "0박1일",
  styles: ["유명 관광지는 필수"],
  pace: "빼곡한 일정 선호",
  desired_places: [],
  hotel: ""
};

type AddedPlaceInput = { placeName: string; placeId: string; lat?: number; lng?: number };
type FocusedAirportRequest = { requestId: number; id: string; code: string; name: string; lat: number; lng: number };
type AnchorSelectionTarget = AirportSelectionTarget | "hotel";

function dedupe(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (const value of values) {
    const normalized = value.trim();
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

function parsePlaces(rawText: string): string[] {
  return dedupe(rawText.split(/[\n,]/g));
}

function parseDurationDays(durationText: string): number | null {
  const match = durationText.match(/^\s*(\d+)\s*박\s*(\d+)\s*일\s*$/);
  if (!match) {
    return null;
  }

  const nights = Number(match[1]);
  const days = Number(match[2]);
  if (!Number.isInteger(nights) || !Number.isInteger(days) || nights < 0 || days <= 0) {
    return null;
  }
  if (days !== nights + 1) {
    return null;
  }
  return days;
}

function toDurationFromDayCount(dayCount: number): string {
  const safeDays = Math.max(1, Math.floor(dayCount));
  const nights = Math.max(0, safeDays - 1);
  return `${nights}박${safeDays}일`;
}

function createEmptyEditableDay(dayIndex: number): EditableDay {
  return {
    dayIndex,
    reason: "",
    places: [],
    placeIds: [],
    startPlaceId: "",
    endPlaceId: "",
    routePreview: []
  };
}

function createEditableDays(dayCount: number): EditableDay[] {
  const safeDayCount = Math.max(1, Math.floor(dayCount));
  return Array.from({ length: safeDayCount }, (_, index) => createEmptyEditableDay(index + 1));
}

function reindexEditableDays(days: EditableDay[]): EditableDay[] {
  return days.map((day, index) => ({
    ...day,
    dayIndex: index + 1
  }));
}

function normalizeKeyword(value: string): string {
  return value.trim().toLowerCase();
}

function normalizeLocationName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "");
}

const MAP_SEARCH_DESTINATION_BY_PREFECTURE = new Map<string, string>([
  ["홋카이도", "삿포로시"],
  ["아오모리", "아오모리시"],
  ["이와테", "모리오카시"],
  ["미야기", "센다이시"],
  ["아키타", "아키타시"],
  ["야마가타", "야마가타시"],
  ["후쿠시마", "후쿠시마시"],
  ["이바라키", "미토시"],
  ["도치기", "우쓰노미야시"],
  ["군마", "마에바시시"],
  ["사이타마", "사이타마시"],
  ["치바", "지바시"],
  ["도쿄", "신주쿠구"],
  ["가나가와", "요코하마시"],
  ["니가타", "니가타시"],
  ["도야마", "도야마시"],
  ["이시카와", "가나자와시"],
  ["후쿠이", "후쿠이시"],
  ["야마나시", "고후시"],
  ["나가노", "나가노시"],
  ["기후", "기후시"],
  ["시즈오카", "시즈오카시"],
  ["아이치", "나고야시"],
  ["미에", "쓰시"],
  ["시가", "오츠시"],
  ["교토", "교토시"],
  ["오사카", "오사카시"],
  ["효고", "고베시"],
  ["나라", "나라시"],
  ["와카야마", "와카야마시"],
  ["돗토리", "돗토리시"],
  ["시마네", "마쓰에시"],
  ["오카야마", "오카야마시"],
  ["히로시마", "히로시마시"],
  ["야마구치", "야마구치시"],
  ["도쿠시마", "도쿠시마시"],
  ["카가와", "다카마쓰시"],
  ["에히메", "마쓰야마시"],
  ["고치", "고치시"],
  ["후쿠오카", "후쿠오카시"],
  ["사가", "사가시"],
  ["나가사키", "나가사키시"],
  ["구마모토", "구마모토시"],
  ["오이타", "오이타시"],
  ["미야자키", "미야자키시"],
  ["가고시마", "가고시마시"],
  ["오키나와", "나하시"]
]);

function toMapSearchDestination(value: string): string {
  const prefecture = value.trim();
  if (!prefecture) {
    return "";
  }
  return MAP_SEARCH_DESTINATION_BY_PREFECTURE.get(prefecture) ?? prefecture;
}

function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRadians = (value: number) => (value * Math.PI) / 180;
  const earthRadiusMeters = 6371000;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusMeters * c;
}

const HANEDA_AIRPORT_CODE = "HND";
const NARITA_AIRPORT_CODE = "NRT";
const KOBE_AIRPORT_CODE = "UKB";
const KANSAI_AIRPORT_CODE = "KIX";
const KITAKYUSHU_AIRPORT_CODE = "KKJ";
const HIROSHIMA_AIRPORT_CODE = "HIJ";
const HOKKAIDO_PREFECTURE_KEY = normalizeLocationName("홋카이도");
const NAGANO_DESTINATION_KEYS = new Set([
  normalizeLocationName("나가노"),
  normalizeLocationName("나가노현"),
  "nagano"
]);
const YAMAGUCHI_DESTINATION_KEYS = new Set([
  normalizeLocationName("야마구치"),
  normalizeLocationName("야마구치현"),
  "yamaguchi"
]);

function isLikelyHokkaidoDestination(destinationKey: string, center: { lat: number; lng: number }): boolean {
  if (destinationKey.includes(HOKKAIDO_PREFECTURE_KEY)) {
    return true;
  }
  return center.lat >= 41 && center.lat <= 46.5 && center.lng >= 139 && center.lng <= 146.5;
}

async function geocodeDestinationCenter(
  destination: string,
  signal?: AbortSignal
): Promise<{ lat: number; lng: number } | null> {
  const query = toMapSearchDestination(destination);
  if (!query) {
    return null;
  }
  if (typeof window === "undefined") {
    return null;
  }
  const maps = window.google?.maps;
  if (!maps?.Geocoder) {
    return null;
  }

  return await new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(null);
      return;
    }
    const geocoder = new maps.Geocoder();
    geocoder.geocode({ address: `일본 ${query}` }, (results, status) => {
      if (signal?.aborted) {
        resolve(null);
        return;
      }
      if (status !== "OK" || !results || results.length === 0) {
        resolve(null);
        return;
      }
      const location = results[0].geometry?.location;
      if (!location) {
        resolve(null);
        return;
      }
      resolve({
        lat: location.lat(),
        lng: location.lng()
      });
    });
  });
}

async function toAirportOptions(
  rows: AirportDirectoryItem[],
  destination: string,
  signal?: AbortSignal
): Promise<AirportOption[]> {
  const destinationKey = normalizeLocationName(destination);
  const mapped = rows.map((row) => {
    const airlines = dedupe((row.airlines || []).map((value) => value.trim()).filter((value) => value.length > 0));
    const locationParts = [row.service_area, row.prefecture]
      .map((value) => (value ?? "").trim())
      .filter((value) => value.length > 0);

    return {
      option: {
        code: row.airport_code,
        nameKo: row.airport_name,
        nameEn: "",
        locationHint: locationParts.length > 0 ? locationParts.join(" · ") : undefined,
        googlePlaceId: (row.google_place_id ?? "").trim() || undefined,
        lat: typeof row.lat === "number" ? row.lat : undefined,
        lng: typeof row.lng === "number" ? row.lng : undefined,
        address: (row.address ?? "").trim() || undefined,
        airlines,
        recommended: false
      },
      prefectureKey: normalizeLocationName(row.prefecture ?? ""),
      serviceAreaKey: normalizeLocationName(row.service_area ?? "")
    };
  });

  const recommendedCodes = new Set<string>();
  const availableAirportCodes = new Set(mapped.map((airport) => airport.option.code));
  const addRecommendedIfAvailable = (code: string) => {
    if (availableAirportCodes.has(code)) {
      recommendedCodes.add(code);
    }
  };

  if (destinationKey) {
    const locationMatches = mapped.filter(
      (airport) => airport.prefectureKey === destinationKey || airport.serviceAreaKey === destinationKey
    );
    if (locationMatches.length > 0) {
      for (const airport of locationMatches) {
        recommendedCodes.add(airport.option.code);
      }
    } else {
      const center = await geocodeDestinationCenter(destination, signal);
      if (center) {
        const includeHokkaidoAirports = isLikelyHokkaidoDestination(destinationKey, center);
        const allGeoCandidates = mapped.filter(
          (airport) => typeof airport.option.lat === "number" && typeof airport.option.lng === "number"
        );
        const distanceCandidates = allGeoCandidates
          .filter((airport) => includeHokkaidoAirports || airport.prefectureKey !== HOKKAIDO_PREFECTURE_KEY);
        const rankedCandidates = (distanceCandidates.length > 0 ? distanceCandidates : allGeoCandidates)
          .map((airport) => ({
            code: airport.option.code,
            distanceMeters: haversineDistanceMeters(center.lat, center.lng, airport.option.lat!, airport.option.lng!)
          }))
          .sort((a, b) => a.distanceMeters - b.distanceMeters);
        const closestTwo = rankedCandidates.slice(0, 2);
        for (const airport of closestTwo) {
          recommendedCodes.add(airport.code);
        }

        if (YAMAGUCHI_DESTINATION_KEYS.has(destinationKey)) {
          recommendedCodes.clear();
          addRecommendedIfAvailable(KITAKYUSHU_AIRPORT_CODE);
          addRecommendedIfAvailable(HIROSHIMA_AIRPORT_CODE);
        } else {
          if (NAGANO_DESTINATION_KEYS.has(destinationKey)) {
            addRecommendedIfAvailable(HANEDA_AIRPORT_CODE);
            addRecommendedIfAvailable(NARITA_AIRPORT_CODE);
          }
          if (recommendedCodes.has(HANEDA_AIRPORT_CODE)) {
            addRecommendedIfAvailable(NARITA_AIRPORT_CODE);
          }
          if (recommendedCodes.has(KOBE_AIRPORT_CODE)) {
            addRecommendedIfAvailable(KANSAI_AIRPORT_CODE);
          }
        }
      }
    }
  }

  return mapped.map(({ option }) => ({
    ...option,
    recommended: recommendedCodes.has(option.code)
  }));
}

function resolveDayAnchors(
  day: EditableDay,
  lastDayIndex: number,
  hotelAnchor: string,
  arrivalAnchor: string,
  departureAnchor: string
): { start: string; end: string } {
  const start = day.dayIndex === 1 ? arrivalAnchor : hotelAnchor;
  const end = day.dayIndex === lastDayIndex ? departureAnchor : hotelAnchor;
  return {
    start,
    end
  };
}

function restoreOrderedDisplayNames(
  orderedPlaceIds: string[],
  orderedPlaceQueries: string[],
  placeRegistry: Record<string, PlaceRegistryItem>
): string[] {
  if (orderedPlaceIds.length > 0) {
    return orderedPlaceIds.map((placeId) => {
      const record = placeRegistry[placeId];
      return (record?.display_name ?? "").trim();
    });
  }

  return orderedPlaceQueries.map((value) => value.trim()).filter((value) => value.length > 0);
}

function toEditableDays(data: DraftPlanResponse): EditableDay[] {
  const routesByDay = new Map<number, { ids: string[]; queries: string[] }>();
  for (const route of data.optimized_day_routes || []) {
    routesByDay.set(route.day_index, {
      ids: route.ordered_place_ids || [],
      queries: route.ordered_place_queries || []
    });
  }

  const groups = data.draft_plan?.day_groups || [];
  if (groups.length > 0) {
    return groups
      .slice()
      .sort((a, b) => a.day_index - b.day_index)
      .map((day) => {
        const route = routesByDay.get(day.day_index);
        const orderedPlaceIds = route?.ids || [];
        const orderedRoute = route
          ? restoreOrderedDisplayNames(orderedPlaceIds, route.queries, data.place_registry || {})
          : [];
        const bodyPlaces = orderedRoute.length >= 2 ? orderedRoute.slice(1, -1) : orderedRoute;
        const bodyPlaceIds = orderedPlaceIds.length >= 2 ? orderedPlaceIds.slice(1, -1) : orderedPlaceIds;
        const startPlaceId = orderedPlaceIds[0] || "";
        const endPlaceId =
          orderedPlaceIds.length > 1 ? orderedPlaceIds[orderedPlaceIds.length - 1] : orderedPlaceIds[0] || "";

        return {
          dayIndex: day.day_index,
          reason: day.reason || "",
          places: bodyPlaces,
          placeIds: bodyPlaceIds,
          startPlaceId,
          endPlaceId,
          routePreview: orderedRoute
        };
      });
  }

  return (data.optimized_day_routes || [])
    .slice()
    .sort((a, b) => a.day_index - b.day_index)
    .map((day) => {
      const orderedPlaceIds = day.ordered_place_ids || [];
      const orderedRoute = restoreOrderedDisplayNames(
        orderedPlaceIds,
        day.ordered_place_queries || [],
        data.place_registry || {}
      );
      const bodyPlaces = orderedRoute.length >= 2 ? orderedRoute.slice(1, -1) : orderedRoute;
      const bodyPlaceIds = orderedPlaceIds.length >= 2 ? orderedPlaceIds.slice(1, -1) : orderedPlaceIds;
      const startPlaceId = orderedPlaceIds[0] || "";
      const endPlaceId =
        orderedPlaceIds.length > 1 ? orderedPlaceIds[orderedPlaceIds.length - 1] : orderedPlaceIds[0] || "";

      return {
        dayIndex: day.day_index,
        reason: day.reason || "",
        places: bodyPlaces,
        placeIds: bodyPlaceIds,
        startPlaceId,
        endPlaceId,
        routePreview: orderedRoute
      };
    });
}

function TopNav({ isPlanPage }: { isPlanPage: boolean }) {
  return (
    <header className={`top-nav ${isPlanPage ? "top-nav-plan" : ""}`}>
      <Link className="brand" to="/">
        JOURNEY
      </Link>
      <nav className="top-links">
        <Link to="/">Main</Link>
        <Link to="/trip-info">Trip Info</Link>
        <Link to="/plan">Plan Board</Link>
      </nav>
    </header>
  );
}

function MainPage({ onExplore }: { onExplore: () => void }) {
  return (
    <main className="page-stack">
      <section className="hero">
        <img className="hero-image" src={HERO_IMAGE_URL} alt="산 풍경 위 프리미엄 숙소 전경" />
        <div className="hero-overlay" />
        <div className="hero-copy">
          <p className="eyebrow">Travel Planner</p>
          <h1>Book the best trip of your life</h1>
          <p className="hero-subtitle">
            감성은 트리플처럼, 일정 관리는 원더로그처럼. 여행 컨디션을 먼저 정리하고 바로 일정 보드에서 수정할 수
            있습니다.
          </p>
          <button type="button" className="hero-button" onClick={onExplore}>
            Explore & Plan
          </button>
        </div>
      </section>
    </main>
  );
}

interface TripInfoPageProps {
  form: TripFormRequest;
  isLoading: boolean;
  onChangeForm: (next: TripFormRequest) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  statusMessage: string | null;
  onStartManualPlan: () => void;
}

function TripInfoPage({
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

interface PlanPageProps {
  isLoading: boolean;
  statusMessage: string | null;
  result: DraftPlanResponse | null;
  editableDays: EditableDay[];
  placeRegistry: Record<string, PlaceRegistryItem>;
  mapCenterQuery: string;
  onMoveToDestinationSelection: () => void;
  onMoveToInfo: () => void;
  onRerunFromEdits: () => Promise<void>;
  onAddDay: () => void;
  onRemoveDay: (dayIndex: number) => void;
  onRemoveDayPlace: (dayIndex: number, placeIndex: number) => void;
  onReorderDayPlace: (dayIndex: number, fromIndex: number, toIndex: number) => void;
  onAddPlaceToDay: (dayIndex: number, placeName: string, placeId: string, lat?: number, lng?: number) => void;
  onApplyAirportSelection: (target: AirportSelectionTarget, airport: AirportOption) => void;
  onApplyHotelSelection: (hotel: HotelOption) => void;
}

function PlanPage({
  isLoading,
  statusMessage,
  result,
  editableDays,
  placeRegistry,
  mapCenterQuery,
  onMoveToDestinationSelection,
  onMoveToInfo,
  onRerunFromEdits,
  onAddDay,
  onRemoveDay,
  onRemoveDayPlace,
  onReorderDayPlace,
  onAddPlaceToDay,
  onApplyAirportSelection,
  onApplyHotelSelection
}: PlanPageProps) {
  const [selectedDayIndex, setSelectedDayIndex] = useState<number | null>(null);
  const [routeFitRequestId, setRouteFitRequestId] = useState(0);
  const [draggingStop, setDraggingStop] = useState<{ dayIndex: number; placeIndex: number } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ dayIndex: number; placeIndex: number } | null>(null);
  const [airportDrawerTarget, setAirportDrawerTarget] = useState<AirportSelectionTarget | null>(null);
  const [isHotelDrawerOpen, setIsHotelDrawerOpen] = useState(false);
  const [selectedAirports, setSelectedAirports] = useState<Partial<Record<AirportSelectionTarget, AirportOption>>>({});
  const [selectedHotel, setSelectedHotel] = useState<HotelOption | null>(null);
  const [airportOptions, setAirportOptions] = useState<AirportOption[]>([]);
  const [isAirportLoading, setIsAirportLoading] = useState(false);
  const [airportLoadError, setAirportLoadError] = useState<string | null>(null);
  const [focusedAirport, setFocusedAirport] = useState<FocusedAirportRequest | null>(null);
  const focusedAirportRequestIdRef = useRef(0);

  useEffect(() => {
    if (editableDays.length === 0) {
      setSelectedDayIndex(null);
      return;
    }
    setSelectedDayIndex((prev) =>
      prev && editableDays.some((day) => day.dayIndex === prev) ? prev : editableDays[0].dayIndex
    );
  }, [editableDays]);

  const openAirportDrawer = useCallback((target: AirportSelectionTarget) => {
    setIsHotelDrawerOpen(false);
    setAirportDrawerTarget(target);
  }, []);

  const openHotelDrawer = useCallback(() => {
    setAirportDrawerTarget(null);
    setIsHotelDrawerOpen(true);
  }, []);

  const openAnchorPicker = useCallback(
    (target: AnchorSelectionTarget | null) => {
      if (target === "hotel") {
        openHotelDrawer();
        return;
      }
      if (target) {
        openAirportDrawer(target);
      }
    },
    [openAirportDrawer, openHotelDrawer]
  );

  useEffect(() => {
    if (airportDrawerTarget === null) {
      return;
    }

    const controller = new AbortController();
    let active = true;
    setIsAirportLoading(true);
    setAirportLoadError(null);

    listAirports({ limit: 500, signal: controller.signal })
      .then(async (rows) => {
        if (!active || controller.signal.aborted) {
          return;
        }
        const options = await toAirportOptions(rows, mapCenterQuery, controller.signal);
        if (!active || controller.signal.aborted) {
          return;
        }
        setAirportOptions(options);
      })
      .catch((error) => {
        if (!active || controller.signal.aborted) {
          return;
        }
        const message = error instanceof Error ? error.message : "공항 목록을 불러오지 못했습니다.";
        setAirportLoadError(message);
      })
      .finally(() => {
        if (!active) {
          return;
        }
        setIsAirportLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [airportDrawerTarget, mapCenterQuery]);

  const selectedDay = useMemo(
    () => editableDays.find((day) => day.dayIndex === selectedDayIndex) || null,
    [editableDays, selectedDayIndex]
  );

  const draftPlan = result?.draft_plan;
  const hotelAnchor = (draftPlan?.hotel_query || "").trim();
  const arrivalAnchor = (draftPlan?.arrival_airport_query || "").trim();
  const departureAnchor = (draftPlan?.departure_airport_query || "").trim();
  const emptyGuideTextByType = {
    hotel: "여행 중 머무를 숙소를 추가하세요.",
    arrival: "일본에 도착하는 공항을 추가하세요.",
    departure: "한국으로 돌아가는 공항을 추가하세요."
  } as const;
  const displayNameByQuery = useMemo(() => {
    const out = new Map<string, string>();
    for (const record of Object.values(placeRegistry || {})) {
      const query = (record?.query || "").trim();
      if (!query || out.has(query)) {
        continue;
      }
      const displayName = (record?.display_name ?? "").trim();
      if (!displayName) {
        continue;
      }
      out.set(query, displayName);
    }
    return out;
  }, [placeRegistry]);
  const selectedArrivalAirport = selectedAirports.arrival;
  const selectedDepartureAirport = selectedAirports.departure;
  const hotelAnchorDisplay = selectedHotel?.name || displayNameByQuery.get(hotelAnchor) || hotelAnchor || "";
  const arrivalAnchorDisplay =
    selectedArrivalAirport?.nameKo || displayNameByQuery.get(arrivalAnchor) || arrivalAnchor || "";
  const departureAnchorDisplay =
    selectedDepartureAirport?.nameKo || displayNameByQuery.get(departureAnchor) || departureAnchor || "";
  const currentDrawerAirportCode = airportDrawerTarget ? (selectedAirports[airportDrawerTarget]?.code ?? "").trim() : "";
  const currentDrawerAirportName = (
    airportDrawerTarget === "arrival"
      ? arrivalAnchorDisplay
      : airportDrawerTarget === "departure"
      ? departureAnchorDisplay
      : ""
  ).trim();
  const normalizedCurrentDrawerAirportCode = normalizeKeyword(currentDrawerAirportCode);
  const normalizedCurrentDrawerAirportName = normalizeKeyword(currentDrawerAirportName);
  const linkedHotelAnchor = hotelAnchorDisplay;
  const linkedArrivalAnchor = arrivalAnchorDisplay;
  const linkedDepartureAnchor = departureAnchorDisplay;
  const lastDayIndex = useMemo(
    () => editableDays.reduce((max, day) => Math.max(max, day.dayIndex), 0),
    [editableDays]
  );
  const airportDirectoryPoints = useMemo(() => {
    const out: Array<{ id: string; code: string; name: string; lat: number; lng: number; recommended: boolean }> = [];
    for (const airport of airportOptions) {
      if (typeof airport.lat !== "number" || typeof airport.lng !== "number") {
        continue;
      }
      if (airportDrawerTarget !== null) {
        const normalizedAirportCode = normalizeKeyword(airport.code);
        const normalizedAirportName = normalizeKeyword(airport.nameKo);
        const matchesCurrentByCode =
          normalizedCurrentDrawerAirportCode.length > 0 && normalizedAirportCode === normalizedCurrentDrawerAirportCode;
        const matchesCurrentByName =
          normalizedCurrentDrawerAirportCode.length === 0 &&
          normalizedCurrentDrawerAirportName.length > 0 &&
          normalizedAirportName === normalizedCurrentDrawerAirportName;
        if (matchesCurrentByCode || matchesCurrentByName) {
          continue;
        }
      }
      out.push({
        id: airport.code,
        code: airport.code,
        name: airport.nameKo,
        lat: airport.lat,
        lng: airport.lng,
        recommended: airport.recommended === true
      });
    }
    return out;
  }, [
    airportOptions,
    airportDrawerTarget,
    normalizedCurrentDrawerAirportCode,
    normalizedCurrentDrawerAirportName
  ]);
  const handleFocusAirportOnMap = useCallback((airport: AirportOption) => {
    if (typeof airport.lat !== "number" || typeof airport.lng !== "number") {
      return;
    }
    focusedAirportRequestIdRef.current += 1;
    setFocusedAirport({
      requestId: focusedAirportRequestIdRef.current,
      id: airport.code,
      code: airport.code,
      name: airport.nameKo,
      lat: airport.lat,
      lng: airport.lng
    });
  }, []);

  const scheduleInfoRows = [
    {
      key: "hotel",
      typeClass: "hotel",
      iconSrc: hotelIcon,
      iconAlt: "숙소 아이콘",
      label: "숙소",
      value: hotelAnchorDisplay,
      isEmpty: !hotelAnchorDisplay,
      emptyGuide: emptyGuideTextByType.hotel,
      changeTarget: "hotel" as const
    },
    {
      key: "arrival",
      typeClass: "arrival",
      iconSrc: planeArrivalIcon,
      iconAlt: "입국 공항 아이콘",
      label: "입국 공항",
      value: arrivalAnchorDisplay,
      isEmpty: !arrivalAnchorDisplay,
      emptyGuide: emptyGuideTextByType.arrival,
      changeTarget: "arrival" as const
    },
    {
      key: "departure",
      typeClass: "departure",
      iconSrc: planeDepartureIcon,
      iconAlt: "출국 공항 아이콘",
      label: "출국 공항",
      value: departureAnchorDisplay,
      isEmpty: !departureAnchorDisplay,
      emptyGuide: emptyGuideTextByType.departure,
      changeTarget: "departure" as const
    }
  ];

  const mapDayPoints = useMemo<PlanRoutePoint[]>(() => {
    if (!selectedDay) {
      return [];
    }
    const anchors = resolveDayAnchors(
      selectedDay,
      lastDayIndex,
      linkedHotelAnchor,
      linkedArrivalAnchor,
      linkedDepartureAnchor
    );
    const points: PlanRoutePoint[] = [];
    const startPointType: PlanRoutePoint["pointType"] = selectedDay.dayIndex === 1 ? "airport" : "hotel";
    const endPointType: PlanRoutePoint["pointType"] =
      selectedDay.dayIndex === lastDayIndex ? "airport" : "hotel";
    const appendPoint = (placeId: string, placeName: string, pointType: PlanRoutePoint["pointType"]) => {
      const normalizedPlaceId = placeId.trim();
      const normalizedPlaceName = placeName.trim();
      if (!normalizedPlaceId) {
        return;
      }
      if (!normalizedPlaceName) {
        return;
      }
      const place = placeRegistry[normalizedPlaceId];
      if (typeof place?.lat !== "number" || typeof place?.lng !== "number") {
        return;
      }
      points.push({
        placeId: normalizedPlaceId,
        placeName: normalizedPlaceName,
        lat: place.lat,
        lng: place.lng,
        pointType
      });
    };

    appendPoint(selectedDay.startPlaceId, anchors.start, startPointType);
    for (let index = 0; index < selectedDay.places.length; index += 1) {
      appendPoint(selectedDay.placeIds[index] || "", selectedDay.places[index], "attraction");
    }
    appendPoint(selectedDay.endPlaceId, anchors.end, endPointType);
    return points;
  }, [
    selectedDay,
    lastDayIndex,
    linkedHotelAnchor,
    linkedArrivalAnchor,
    linkedDepartureAnchor,
    placeRegistry
  ]);

  const allPlaceNames = useMemo(
    () =>
      dedupe(
        editableDays.flatMap((day) => {
          const anchors = resolveDayAnchors(
            day,
            lastDayIndex,
            linkedHotelAnchor,
            linkedArrivalAnchor,
            linkedDepartureAnchor
          );
          return [anchors.start, ...day.places, anchors.end];
        })
      ),
    [
      editableDays,
      lastDayIndex,
      linkedHotelAnchor,
      linkedArrivalAnchor,
      linkedDepartureAnchor
    ]
  );
  const placeVisuals = usePlaceVisuals({
    placeNames: allPlaceNames,
    placeRegistry,
    fallbackQuery: mapCenterQuery
  });

  const summary = useMemo(() => {
    const dayCount = editableDays.length;
    const totalPlaces = editableDays.reduce((acc, day) => acc + day.places.length, 0);
    return { dayCount, totalPlaces };
  }, [editableDays]);
  const hasEditablePlan = editableDays.length > 0;

  const selectedDayNumber = selectedDay?.dayIndex ?? null;
  const handleAddPlaceFromMap = useCallback(
    ({ placeName, placeId, lat, lng }: AddedPlaceInput) => {
      if (selectedDayNumber === null) {
        return;
      }
      onAddPlaceToDay(selectedDayNumber, placeName, placeId, lat, lng);
    },
    [selectedDayNumber, onAddPlaceToDay]
  );
  const handleFitDayOnMap = useCallback((dayIndex: number) => {
    setSelectedDayIndex(dayIndex);
    setRouteFitRequestId((prev) => prev + 1);
  }, []);
  const handleRemoveDayWithAirportAnchors = useCallback(
    (dayIndex: number) => {
      if (editableDays.length <= 1) {
        return;
      }
      const isFirstDay = dayIndex === 1;
      const isLastDay = dayIndex === lastDayIndex;
      onRemoveDay(dayIndex);
      if (isFirstDay && selectedArrivalAirport) {
        onApplyAirportSelection("arrival", selectedArrivalAirport);
      }
      if (isLastDay && selectedDepartureAirport) {
        onApplyAirportSelection("departure", selectedDepartureAirport);
      }
    },
    [
      editableDays.length,
      lastDayIndex,
      onApplyAirportSelection,
      onRemoveDay,
      selectedArrivalAirport,
      selectedDepartureAirport
    ]
  );

  function getStopVisual(
    placeName: string,
    seedKey: string
  ): { rating: number | null; userRatingsTotal: number | null; thumbSrc: string } {
    const visual = placeVisuals[placeName];
    const thumbSrc =
      visual?.photoUrl ??
      `https://picsum.photos/seed/${encodeURIComponent(`${mapCenterQuery}-${seedKey}-${placeName}`)}/420/270`;
    return {
      rating: visual?.rating ?? null,
      userRatingsTotal: visual?.userRatingsTotal ?? null,
      thumbSrc
    };
  }

  function renderStopMeta(rating: number | null, userRatingsTotal: number | null) {
    if (rating === null) {
      return <div className="stop-meta">평점/리뷰 정보 없음</div>;
    }

    return (
      <div className="stop-meta">
        <span className="stop-rating-star">★</span>
        <span className="stop-rating-value">{rating.toFixed(1)}</span>
        <span className="stop-rating-count">({(userRatingsTotal ?? 0).toLocaleString()})</span>
      </div>
    );
  }

  function beginDrag(dayIndex: number, placeIndex: number, event: DragEvent<HTMLLIElement>) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", `${dayIndex}:${placeIndex}`);
    setDraggingStop({ dayIndex, placeIndex });
    setDropTarget({ dayIndex, placeIndex });
  }

  function setDragOverTarget(dayIndex: number, placeIndex: number, event: DragEvent<HTMLElement>) {
    if (!draggingStop || draggingStop.dayIndex !== dayIndex) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTarget((prev) => {
      if (prev?.dayIndex === dayIndex && prev.placeIndex === placeIndex) {
        return prev;
      }
      return { dayIndex, placeIndex };
    });
  }

  function completeDrop(dayIndex: number, toIndex: number, event: DragEvent<HTMLElement>) {
    if (!draggingStop || draggingStop.dayIndex !== dayIndex) {
      return;
    }
    event.preventDefault();
    if (draggingStop.placeIndex !== toIndex) {
      onReorderDayPlace(dayIndex, draggingStop.placeIndex, toIndex);
    }
    setDraggingStop(null);
    setDropTarget(null);
  }

  function finishDrag() {
    setDraggingStop(null);
    setDropTarget(null);
  }

  return (
    <main className="page-stack plan-page">
      <div className="plan-layout">
        <div className="plan-sidebar-overlay">
          <aside className="plan-sidebar">
          <div className="plan-sidebar-head">
            <div>
              <p className="plan-sidebar-brand">JOURNEY</p>
              <h2>일정 계획 및 수정</h2>
            </div>
            <div className="plan-sidebar-head-actions">
              <button type="button" className="secondary-button" onClick={onMoveToDestinationSelection}>
                여행지 선택으로
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={onRerunFromEdits}
                disabled={isLoading || editableDays.length === 0}
              >
              재최적화
              </button>
            </div>
          </div>

          <div className="board-summary">
            <p>일정 일수: {summary.dayCount}일</p>
            <p>총 장소 수: {summary.totalPlaces}개</p>
          </div>
          {statusMessage ? <p className="status-message">{statusMessage}</p> : null}

          {hasEditablePlan ? (
            <section className="schedule-info-card" aria-label="일정 정보">
              <div className="schedule-info-head">
                <h3>일정 정보</h3>
              </div>
              <ul className="schedule-info-list">
                {scheduleInfoRows.map((row) => (
                  <li key={row.key} className={`schedule-info-item schedule-info-item-${row.typeClass}`}>
                    <div className="schedule-info-main">
                      <span className={`schedule-info-icon-wrap schedule-info-icon-wrap-${row.typeClass}`}>
                        <img className="schedule-info-icon" src={row.iconSrc} alt={row.iconAlt} />
                      </span>
                      <p className="schedule-info-label">{row.label}</p>
                      <p className={`schedule-info-value ${row.isEmpty ? "is-empty" : ""}`}>
                        {row.isEmpty ? row.emptyGuide : row.value}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="schedule-info-change-button"
                      onClick={() => {
                        openAnchorPicker(row.changeTarget);
                      }}
                      disabled={!row.changeTarget}
                    >
                      {row.isEmpty ? "추가" : "변경"}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {hasEditablePlan ? (
            <div className="itinerary-stack">
              {editableDays.map((day) => {
                const isSelected = selectedDayIndex === day.dayIndex;
                const anchors = resolveDayAnchors(
                  day,
                  lastDayIndex,
                  linkedHotelAnchor,
                  linkedArrivalAnchor,
                  linkedDepartureAnchor
                );
                const isStartDropTarget =
                  dropTarget?.dayIndex === day.dayIndex && dropTarget.placeIndex === 0;
                const isEndDropTarget =
                  dropTarget?.dayIndex === day.dayIndex && dropTarget.placeIndex === day.places.length;
                const startAnchorMeta =
                  day.dayIndex === 1
                    ? {
                        type: "arrival" as const,
                        changeTarget: "arrival" as const,
                        label: "입국 공항",
                        buttonLabel: "공항 변경",
                        iconSrc: planeArrivalIcon,
                        iconAlt: "입국 공항 아이콘"
                      }
                    : {
                        type: "hotel" as const,
                        changeTarget: "hotel" as const,
                        label: "숙소",
                        buttonLabel: "숙소 변경",
                        iconSrc: hotelIcon,
                        iconAlt: "숙소 아이콘"
                      };
                const endAnchorMeta =
                  day.dayIndex === lastDayIndex
                    ? {
                        type: "departure" as const,
                        changeTarget: "departure" as const,
                        label: "출국 공항",
                        buttonLabel: "공항 변경",
                        iconSrc: planeDepartureIcon,
                        iconAlt: "출국 공항 아이콘"
                      }
                    : {
                        type: "hotel" as const,
                        changeTarget: "hotel" as const,
                        label: "숙소",
                        buttonLabel: "숙소 변경",
                        iconSrc: hotelIcon,
                        iconAlt: "숙소 아이콘"
                      };
                return (
                  <article key={day.dayIndex} className={`itinerary-section ${isSelected ? "active" : ""}`}>
                    <div className="itinerary-header">
                      <button
                        type="button"
                        className="day-select-button"
                        onClick={() => setSelectedDayIndex(day.dayIndex)}
                      >
                        <span className="itinerary-caret">⌄</span>
                        <strong>{day.dayIndex}일차</strong>
                      </button>
                      <div className="day-header-actions">
                      <button
                        type="button"
                        className={`day-fit-map-button ${selectedDayIndex === day.dayIndex ? "is-active" : ""}`}
                        onClick={() => handleFitDayOnMap(day.dayIndex)}
                        aria-label={`${day.dayIndex}일차 전체 위치 보기`}
                      >
                        전체 위치 보기
                      </button>
                      <button
                        type="button"
                        className="day-remove-button"
                        onClick={() => handleRemoveDayWithAirportAnchors(day.dayIndex)}
                        disabled={editableDays.length <= 1}
                      >
                        일정 삭제
                      </button>
                      </div>
                    </div>

                    <p className="itinerary-reason">{day.reason || "일차 자동 채우기 · 경로 최적화를 적용했습니다."}</p>

                    <ul className="itinerary-stop-list">
                      <li
                        className={`itinerary-stop-item itinerary-stop-item-anchor ${
                          isStartDropTarget ? "is-drop-target" : ""
                        }`}
                        onDragOver={(event) => setDragOverTarget(day.dayIndex, 0, event)}
                        onDrop={(event) => completeDrop(day.dayIndex, 0, event)}
                      >
                        <div className={`anchor-card anchor-card-${startAnchorMeta.type}`}>
                          <div className="anchor-card-icon-wrap">
                            <img className="anchor-card-icon" src={startAnchorMeta.iconSrc} alt={startAnchorMeta.iconAlt} />
                          </div>
                          <div className="anchor-card-content">
                            <p className="anchor-card-label">{startAnchorMeta.label}</p>
                            {anchors.start ? <h4 className="anchor-card-title">{anchors.start}</h4> : null}
                          </div>
                          <div className="anchor-card-actions">
                            <button
                              type="button"
                              className="anchor-change-button"
                              onClick={() => openAnchorPicker(startAnchorMeta.changeTarget)}
                              disabled={!startAnchorMeta.changeTarget}
                            >
                              {startAnchorMeta.buttonLabel}
                            </button>
                          </div>
                        </div>
                      </li>

                      {day.places.map((place, placeIndex) => {
                        const { rating, userRatingsTotal, thumbSrc } = getStopVisual(
                          place,
                          `${day.dayIndex}-${placeIndex}`
                        );
                        const isDragging =
                          draggingStop?.dayIndex === day.dayIndex && draggingStop.placeIndex === placeIndex;
                        const isDropTarget =
                          dropTarget?.dayIndex === day.dayIndex && dropTarget.placeIndex === placeIndex && !isDragging;

                        return (
                          <li
                            key={`${day.dayIndex}-${placeIndex}`}
                            className={`itinerary-stop-item itinerary-stop-item-draggable ${
                              isDragging ? "is-dragging" : ""
                            } ${isDropTarget ? "is-drop-target" : ""}`}
                            draggable
                            onDragStart={(event) => beginDrag(day.dayIndex, placeIndex, event)}
                            onDragOver={(event) => setDragOverTarget(day.dayIndex, placeIndex, event)}
                            onDrop={(event) => completeDrop(day.dayIndex, placeIndex, event)}
                            onDragEnd={finishDrag}
                          >
                          <div className="stop-rail">
                            <span className="stop-index">{placeIndex + 1}</span>
                            <span className="stop-line" />
                          </div>

                          <div className="stop-main-row">
                            <div className="stop-card stop-card-draggable">
                              <div className="stop-card-body">
                                <div className="stop-card-content">
                                  <h4 className="stop-title">{place}</h4>
                                  <p className="stop-memo">드래그해서 원하는 위치로 이동하세요</p>
                                  {renderStopMeta(rating, userRatingsTotal)}
                                </div>
                                <img
                                  className="stop-thumb"
                                  src={thumbSrc}
                                  alt={`${place} 썸네일`}
                                  loading="lazy"
                                />
                              </div>
                            </div>

                            <div className="stop-actions">
                              <button
                                type="button"
                                onClick={() => onRemoveDayPlace(day.dayIndex, placeIndex)}
                                aria-label="삭제"
                              >
                                🗑
                              </button>
                            </div>
                          </div>
                          </li>
                        );
                      })}

                      <li
                        className={`itinerary-stop-item itinerary-stop-item-anchor ${
                          isEndDropTarget ? "is-drop-target" : ""
                        }`}
                        onDragOver={(event) => setDragOverTarget(day.dayIndex, day.places.length, event)}
                        onDrop={(event) => completeDrop(day.dayIndex, day.places.length, event)}
                      >
                        <div className={`anchor-card anchor-card-${endAnchorMeta.type}`}>
                          <div className="anchor-card-icon-wrap">
                            <img className="anchor-card-icon" src={endAnchorMeta.iconSrc} alt={endAnchorMeta.iconAlt} />
                          </div>
                          <div className="anchor-card-content">
                            <p className="anchor-card-label">{endAnchorMeta.label}</p>
                            {anchors.end ? <h4 className="anchor-card-title">{anchors.end}</h4> : null}
                          </div>
                          <div className="anchor-card-actions">
                            <button
                              type="button"
                              className="anchor-change-button"
                              onClick={() => openAnchorPicker(endAnchorMeta.changeTarget)}
                              disabled={!endAnchorMeta.changeTarget}
                            >
                              {endAnchorMeta.buttonLabel}
                            </button>
                          </div>
                        </div>
                      </li>
                    </ul>

                    <div className="add-stop-row">
                      <PlaceAutocompleteInput
                        className="place-autocomplete-shell--day-stop"
                        variant="placeWidget"
                        placeholder="장소 추가"
                        onSelectPlace={({ placeName, placeId, lat, lng }) =>
                          onAddPlaceToDay(day.dayIndex, placeName, placeId, lat, lng)
                        }
                      />
                    </div>
                  </article>
                );
              })}
              <div className="plan-add-schedule-row">
                <button type="button" className="plan-add-schedule-button" onClick={onAddDay}>
                  <span className="plan-add-schedule-button-content">
                    <span className="plan-add-schedule-icon" aria-hidden="true">
                      +
                    </span>
                    <span className="plan-add-schedule-label">일정 추가</span>
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="empty-sidebar">
              <p>아직 일정이 없습니다. 일차를 추가하거나 여행 기본 정보를 먼저 입력해 주세요.</p>
              <button type="button" className="secondary-button" onClick={onMoveToInfo}>
                여행 기본 정보로 이동
              </button>
            </div>
          )}
          </aside>
          <AirportPickerDrawer
            open={airportDrawerTarget !== null}
            target={airportDrawerTarget}
            airports={airportOptions}
            loading={isAirportLoading}
            errorMessage={airportLoadError}
            selectedAirportCode={airportDrawerTarget ? selectedAirports[airportDrawerTarget]?.code : undefined}
            currentAirportName={
              airportDrawerTarget === "arrival"
                ? arrivalAnchorDisplay
                : airportDrawerTarget === "departure"
                ? departureAnchorDisplay
                : ""
            }
            onClose={() => setAirportDrawerTarget(null)}
            onFocusAirportOnMap={handleFocusAirportOnMap}
            onConfirm={(airport) => {
              if (!airportDrawerTarget) {
                return;
              }
              setSelectedAirports((prev) => ({
                ...prev,
                [airportDrawerTarget]: airport
              }));
              onApplyAirportSelection(airportDrawerTarget, airport);
              setAirportDrawerTarget(null);
            }}
          />
          <HotelPickerDrawer
            open={isHotelDrawerOpen}
            selectedHotel={selectedHotel}
            currentHotelName={hotelAnchorDisplay}
            onClose={() => setIsHotelDrawerOpen(false)}
            onConfirm={(hotel) => {
              setSelectedHotel(hotel);
              onApplyHotelSelection(hotel);
              setIsHotelDrawerOpen(false);
            }}
          />
        </div>

        <section className="map-stage map-stage-full">
          <GooglePlanMap
            points={mapDayPoints}
            fallbackQuery={mapCenterQuery.trim() ? `일본 ${toMapSearchDestination(mapCenterQuery)}` : mapCenterQuery}
            selectedDayIndex={selectedDayNumber}
            routeFitRequestId={routeFitRequestId}
            airportDirectoryPoints={airportDirectoryPoints}
            showAirportDirectory={airportDrawerTarget !== null}
            focusedAirport={focusedAirport}
            onAddPlaceFromMap={handleAddPlaceFromMap}
          />
        </section>
      </div>
    </main>
  );
}

function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const isPlanPage = location.pathname === "/plan";
  const [form, setForm] = useState<TripFormRequest>(DEFAULT_FORM);
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [result, setResult] = useState<DraftPlanResponse | null>(null);
  const [editableDays, setEditableDays] = useState<EditableDay[]>([]);
  const [manualPlaceRegistry, setManualPlaceRegistry] = useState<Record<string, PlaceRegistryItem>>({});
  const mergedPlaceRegistry = useMemo(
    () => ({ ...(result?.place_registry ?? {}), ...manualPlaceRegistry }),
    [result?.place_registry, manualPlaceRegistry]
  );

  useEffect(() => {
    if (editableDays.length === 0) {
      return;
    }
    const nextDuration = toDurationFromDayCount(editableDays.length);
    setForm((prev) => (prev.duration === nextDuration ? prev : { ...prev, duration: nextDuration }));
  }, [editableDays.length]);

  async function runPlanner(payload: TripFormRequest) {
    setIsLoading(true);
    setStatusMessage("일정 초안을 생성하고 있습니다...");

    try {
      const data = await createDraftPlan(payload);
      setResult(data);
      setEditableDays(toEditableDays(data));

      if (data.status === "failed") {
        const reason = data.errors?.[0] || "일정 생성에 실패했습니다.";
        setStatusMessage(reason);
      } else {
        setStatusMessage("초안 생성 완료. 아래에서 일정 순서를 바로 수정할 수 있습니다.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "일정 생성 요청에 실패했습니다.";
      setStatusMessage(message);
      setResult(null);
      setEditableDays([]);
    } finally {
      setIsLoading(false);
    }
  }

  async function handleGenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!form.destination.trim()) {
      setStatusMessage("여행지를 선택해 주세요.");
      return;
    }

    if (form.styles.length === 0) {
      setStatusMessage("여행 스타일은 최소 1개 이상 선택해 주세요.");
      return;
    }

    navigate("/plan");
    await runPlanner(form);
  }

  function startManualPlanning() {
    if (!form.destination.trim()) {
      setStatusMessage("여행지를 선택해 주세요.");
      return;
    }

    const dayCount = parseDurationDays(form.duration) ?? 1;
    setResult(null);
    setManualPlaceRegistry({});
    setEditableDays(createEditableDays(dayCount));
    setStatusMessage("직접 일정을 만들 수 있어요. 일차를 추가/삭제하고 장소를 배치해 보세요.");
    navigate("/plan");
  }

  function addDay() {
    setEditableDays((prev) => [...prev, createEmptyEditableDay(prev.length + 1)]);
  }

  function removeDay(dayIndex: number) {
    setEditableDays((prev) => {
      if (prev.length <= 1) {
        return prev;
      }
      const filtered = prev.filter((day) => day.dayIndex !== dayIndex);
      if (filtered.length === prev.length) {
        return prev;
      }
      return reindexEditableDays(filtered);
    });
  }

  function removeDayPlace(dayIndex: number, placeIndex: number) {
    setEditableDays((prev) =>
      prev.map((day) => {
        if (day.dayIndex !== dayIndex) {
          return day;
        }
        return {
          ...day,
          places: day.places.filter((_, index) => index !== placeIndex),
          placeIds: day.placeIds.filter((_, index) => index !== placeIndex)
        };
      })
    );
  }

  function reorderDayPlace(dayIndex: number, fromIndex: number, toIndex: number) {
    setEditableDays((prev) =>
      prev.map((day) => {
        if (day.dayIndex !== dayIndex) {
          return day;
        }
        if (
          fromIndex < 0 ||
          fromIndex >= day.places.length ||
          toIndex < 0 ||
          toIndex > day.places.length ||
          fromIndex === toIndex
        ) {
          return day;
        }

        const nextPlaces = day.places.slice();
        const nextPlaceIds = day.placeIds.slice();
        const [moved] = nextPlaces.splice(fromIndex, 1);
        const [movedPlaceId] = nextPlaceIds.splice(fromIndex, 1);
        if (moved === undefined || movedPlaceId === undefined) {
          return day;
        }
        nextPlaces.splice(toIndex, 0, moved);
        nextPlaceIds.splice(toIndex, 0, movedPlaceId);
        return { ...day, places: nextPlaces, placeIds: nextPlaceIds };
      })
    );
  }

  function addPlaceToDay(dayIndex: number, placeName: string, placeId: string, lat?: number, lng?: number) {
    const candidateName = placeName.trim();
    const candidatePlaceId = placeId.trim();
    if (!candidateName || !candidatePlaceId) {
      return;
    }

    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      const safeLat = Number(lat);
      const safeLng = Number(lng);
      setManualPlaceRegistry((prev) => {
        const existing = prev[candidatePlaceId];
        if (existing && existing.lat === safeLat && existing.lng === safeLng && existing.display_name === candidateName) {
          return prev;
        }
        return {
          ...prev,
          [candidatePlaceId]: {
            ...(existing ?? {}),
            place_id: candidatePlaceId,
            query: candidateName,
            display_name: candidateName,
            lat: safeLat,
            lng: safeLng,
            place_type: "attraction",
            type: "attraction"
          }
        };
      });
    }

    setEditableDays((prev) =>
      prev.map((day) => {
        if (day.dayIndex !== dayIndex) {
          return day;
        }
        if (day.placeIds.includes(candidatePlaceId)) {
          return day;
        }
        return {
          ...day,
          places: [...day.places, candidateName],
          placeIds: [...day.placeIds, candidatePlaceId]
        };
      })
    );
  }

  function applyAirportSelection(target: AirportSelectionTarget, airport: AirportOption) {
    const placeId = (airport.googlePlaceId ?? "").trim();
    const placeName = airport.nameKo.trim();
    if (!placeId || !placeName) {
      return;
    }

    setManualPlaceRegistry((prev) => {
      const existing = prev[placeId];
      const next: PlaceRegistryItem = {
        ...(existing ?? {}),
        place_id: placeId,
        query: placeName,
        display_name: placeName,
        place_type: "airport",
        type: "airport"
      };

      if (typeof airport.lat === "number" && typeof airport.lng === "number") {
        next.lat = airport.lat;
        next.lng = airport.lng;
      }
      return {
        ...prev,
        [placeId]: next
      };
    });

    setEditableDays((prev) => {
      if (prev.length === 0) {
        return prev;
      }
      const lastDayIndex = prev.reduce((max, day) => Math.max(max, day.dayIndex), 0);
      return prev.map((day) => {
        if (target === "arrival" && day.dayIndex === 1) {
          if (day.startPlaceId === placeId) {
            return day;
          }
          return {
            ...day,
            startPlaceId: placeId
          };
        }

        if (target === "departure" && day.dayIndex === lastDayIndex) {
          if (day.endPlaceId === placeId) {
            return day;
          }
          return {
            ...day,
            endPlaceId: placeId
          };
        }

        return day;
      });
    });
  }

  function applyHotelSelection(hotel: HotelOption) {
    const placeId = hotel.placeId.trim();
    const placeName = hotel.name.trim();
    if (!placeId || !placeName) {
      return;
    }

    setForm((prev) => (prev.hotel === placeName ? prev : { ...prev, hotel: placeName }));

    setManualPlaceRegistry((prev) => {
      const existing = prev[placeId];
      const next: PlaceRegistryItem = {
        ...(existing ?? {}),
        place_id: placeId,
        query: placeName,
        display_name: placeName,
        place_type: "hotel",
        type: "hotel"
      };

      if (typeof hotel.lat === "number" && typeof hotel.lng === "number") {
        next.lat = hotel.lat;
        next.lng = hotel.lng;
      }

      return {
        ...prev,
        [placeId]: next
      };
    });

    setEditableDays((prev) => {
      if (prev.length === 0) {
        return prev;
      }
      const lastDayIndex = prev.reduce((max, day) => Math.max(max, day.dayIndex), 0);
      return prev.map((day) => {
        const isFirstDay = day.dayIndex === 1;
        const isLastDay = day.dayIndex === lastDayIndex;
        const shouldReplaceStart = !isFirstDay && day.startPlaceId !== placeId;
        const shouldReplaceEnd = !isLastDay && day.endPlaceId !== placeId;

        if (!shouldReplaceStart && !shouldReplaceEnd) {
          return day;
        }

        return {
          ...day,
          startPlaceId: shouldReplaceStart ? placeId : day.startPlaceId,
          endPlaceId: shouldReplaceEnd ? placeId : day.endPlaceId
        };
      });
    });
  }

  async function rerunFromEdits() {
    if (editableDays.length === 0) {
      return;
    }

    const flattenedPlaces = dedupe(editableDays.flatMap((day) => day.places));
    const nextForm: TripFormRequest = {
      ...form,
      desired_places: flattenedPlaces
    };
    setForm(nextForm);
    await runPlanner(nextForm);
  }

  function moveToDestinationSelection() {
    navigate("/trip-info", { state: { stage: "destination" as const } });
  }

  return (
    <div className={`page ${isPlanPage ? "page--plan" : ""}`}>
      {!isPlanPage ? <TopNav isPlanPage={isPlanPage} /> : null}
      <Routes>
        <Route path="/" element={<MainPage onExplore={() => navigate("/trip-info")} />} />
        <Route
          path="/trip-info"
          element={
            <TripInfoPage
              form={form}
              isLoading={isLoading}
              onChangeForm={setForm}
              onSubmit={handleGenerate}
              statusMessage={statusMessage}
              onStartManualPlan={startManualPlanning}
            />
          }
        />
        <Route
          path="/plan"
          element={
            <PlanPage
              isLoading={isLoading}
              statusMessage={statusMessage}
              result={result}
              editableDays={editableDays}
              placeRegistry={mergedPlaceRegistry}
              mapCenterQuery={form.destination}
              onMoveToDestinationSelection={moveToDestinationSelection}
              onMoveToInfo={() => navigate("/trip-info")}
              onRerunFromEdits={rerunFromEdits}
              onAddDay={addDay}
              onRemoveDay={removeDay}
              onRemoveDayPlace={removeDayPlace}
              onReorderDayPlace={reorderDayPlace}
              onAddPlaceToDay={addPlaceToDay}
              onApplyAirportSelection={applyAirportSelection}
              onApplyHotelSelection={applyHotelSelection}
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}

function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  );
}

export default App;

