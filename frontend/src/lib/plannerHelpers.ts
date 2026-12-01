import type { AirportOption } from "../components/AirportPickerDrawer";
import type {
  AirportDirectoryItem,
  DraftPlanResponse,
  EditableDay,
  PlaceRegistryItem,
  TripFormRequest,
  TripPace,
  TripStyle
} from "../types";

export const HERO_IMAGE_URL =
  "https://images.unsplash.com/photo-1519817650390-64a93db51149?auto=format&fit=crop&w=1800&q=80";

export const STYLE_OPTIONS = [
  "도심 위주",
  "균형 있게",
  "근교 위주"
];

export const PACE_OPTIONS = ["빼곡한 일정 선호", "여유로운 일정 선호"];

// 화면의 선택지 문구를 새 API의 여행 입력 값으로 바꾼다
export const STYLE_VALUE_BY_OPTION: Record<string, TripStyle> = {
  "도심 위주": "도시 위주",
  "균형 있게": "균형 있게",
  "근교 위주": "근교 위주"
};

export const PACE_VALUE_BY_OPTION: Record<string, TripPace> = {
  "빼곡한 일정 선호": "빼곡",
  "여유로운 일정 선호": "널널"
};

// 숙소 자동완성에서 고를 수 있는 장소 종류
export const HOTEL_PLACE_TYPES = ["lodging"];

export const DEFAULT_FORM: TripFormRequest = {
  destination: "",
  duration: "",
  styles: [],
  pace: "",
  desired_places: [],
  hotel: ""
};


export function dedupe(values: string[]): string[] {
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

export function parseDurationDays(durationText: string): number | null {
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

export function toDurationFromDayCount(dayCount: number): string {
  const safeDays = Math.max(1, Math.floor(dayCount));
  const nights = Math.max(0, safeDays - 1);
  return `${nights}박${safeDays}일`;
}

export function createEmptyEditableDay(dayIndex: number): EditableDay {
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

export function createEditableDays(dayCount: number): EditableDay[] {
  const safeDayCount = Math.max(1, Math.floor(dayCount));
  return Array.from({ length: safeDayCount }, (_, index) => createEmptyEditableDay(index + 1));
}

export function reindexEditableDays(days: EditableDay[]): EditableDay[] {
  return days.map((day, index) => ({
    ...day,
    dayIndex: index + 1
  }));
}

export function normalizeKeyword(value: string): string {
  return value.trim().toLowerCase();
}

export function normalizeLocationName(value: string): string {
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

export function toMapSearchDestination(value: string): string {
  const prefecture = value.trim();
  if (!prefecture) {
    return "";
  }
  return MAP_SEARCH_DESTINATION_BY_PREFECTURE.get(prefecture) ?? prefecture;
}

export function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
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

export function isLikelyHokkaidoDestination(destinationKey: string, center: { lat: number; lng: number }): boolean {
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

export async function toAirportOptions(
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

export function resolveDayAnchors(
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

export function restoreOrderedDisplayNames(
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

export function toEditableDays(data: DraftPlanResponse): EditableDay[] {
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
