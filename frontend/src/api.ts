import type {
  AirportDirectoryItem,
  CommunityPlaceMarker,
  DraftPlanResponse,
  ManualTripCreateRequest,
  TripCreateRequest,
  TripDay,
  TripFormRequest,
  TripPeriodRequest,
  TripPlacesDocument,
  TripRun,
  TripWithRun
} from "./types";

const API_BASE_URL = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "").replace(/\/+$/, "");

function buildApiUrl(path: string, params?: URLSearchParams): string {
  const query = params?.toString();
  if (!query) {
    return `${API_BASE_URL}${path}`;
  }
  return `${API_BASE_URL}${path}?${query}`;
}

export async function createDraftPlan(payload: TripFormRequest): Promise<DraftPlanResponse> {
  const response = await fetch(buildApiUrl("/api/trips/draft"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || "Failed to generate draft trip plan.");
  }

  return (await response.json()) as DraftPlanResponse;
}

export interface ListCommunityPlacesParams {
  minLat?: number;
  maxLat?: number;
  minLng?: number;
  maxLng?: number;
  centerLat?: number;
  centerLng?: number;
  radiusM?: number;
  limit?: number;
  signal?: AbortSignal;
}

export async function listCommunityPlaces({
  minLat,
  maxLat,
  minLng,
  maxLng,
  centerLat,
  centerLng,
  radiusM,
  limit = 300,
  signal
}: ListCommunityPlacesParams = {}): Promise<CommunityPlaceMarker[]> {
  const params = new URLSearchParams();
  if (minLat !== undefined) {
    params.set("min_lat", String(minLat));
  }
  if (maxLat !== undefined) {
    params.set("max_lat", String(maxLat));
  }
  if (minLng !== undefined) {
    params.set("min_lng", String(minLng));
  }
  if (maxLng !== undefined) {
    params.set("max_lng", String(maxLng));
  }
  if (centerLat !== undefined) {
    params.set("center_lat", String(centerLat));
  }
  if (centerLng !== undefined) {
    params.set("center_lng", String(centerLng));
  }
  if (radiusM !== undefined) {
    params.set("radius_m", String(radiusM));
  }
  params.set("limit", String(limit));

  const response = await fetch(buildApiUrl("/api/community/places", params), {
    method: "GET",
    signal
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || "Failed to load community places.");
  }

  return (await response.json()) as CommunityPlaceMarker[];
}

export interface ListAirportsParams {
  q?: string;
  limit?: number;
  signal?: AbortSignal;
}

export async function listAirports({
  q,
  limit = 300,
  signal
}: ListAirportsParams = {}): Promise<AirportDirectoryItem[]> {
  const params = new URLSearchParams();
  if ((q ?? "").trim()) {
    params.set("q", q!.trim());
  }
  params.set("limit", String(limit));

  const response = await fetch(buildApiUrl("/api/airports", params), {
    method: "GET",
    signal
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || "Failed to load airports.");
  }

  return (await response.json()) as AirportDirectoryItem[];
}

// 새 API(/api/v2)

const JSON_HEADERS = {
  "Content-Type": "application/json"
};

// 새 API의 오류 응답에서 화면에 보여 줄 문구를 만든다.
// 입력 검증 오류(422)는 항목마다 문구가 오고, 모델 검증 문구 앞에는 "Value error, "가 붙는다
async function toApiError(response: Response, fallbackMessage: string): Promise<Error> {
  const text = await response.text();

  try {
    const detail = (JSON.parse(text) as { detail?: unknown }).detail;

    if (typeof detail === "string") {
      return new Error(detail);
    }

    if (Array.isArray(detail)) {
      const messages = detail
        .map((item: { msg?: unknown }) => (typeof item.msg === "string" ? item.msg.replace(/^Value error, /, "") : ""))
        .filter((message) => message.length > 0);
      if (messages.length > 0) {
        return new Error(messages.join(" "));
      }
    }
  } catch {
    // 서버가 꺼져 있을 때처럼 JSON이 아닌 응답
  }

  return new Error(fallbackMessage);
}

async function requestJson<T>(path: string, init: RequestInit, fallbackMessage: string): Promise<T> {
  const response = await fetch(buildApiUrl(path), init);

  if (!response.ok) {
    throw await toApiError(response, fallbackMessage);
  }

  return (await response.json()) as T;
}

export function createTrip(payload: TripCreateRequest): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    "/api/v2/trips",
    { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(payload) },
    "여행을 만들지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

// 직접 일정 만들기: 모든 날이 빈 장소 문서의 여행을 만든다. 실행은 없다
export function createManualTrip(payload: ManualTripCreateRequest): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    "/api/v2/trips/manual",
    { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(payload) },
    "일정을 만들지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

export function getTrip(tripId: string, signal?: AbortSignal): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    `/api/v2/trips/${encodeURIComponent(tripId)}`,
    { method: "GET", signal },
    "여행 정보를 불러오지 못했어요."
  );
}

export function getTripRun(tripId: string, runId: string, signal?: AbortSignal): Promise<TripRun> {
  return requestJson<TripRun>(
    `/api/v2/trips/${encodeURIComponent(tripId)}/runs/${encodeURIComponent(runId)}`,
    { method: "GET", signal },
    "진행 상태를 불러오지 못했어요."
  );
}

// 고친 장소 문서를 저장한다. 문서 단계가 장소로 돌아가고, 동선이 있으면 다시 만들 날(changed_days)도 돌려준다
// 직접 일정에서 일차를 더하거나 뺐으면 바뀐 출국일(departureDate)을 함께 보낸다
export function saveTripPlaces(
  tripId: string,
  revision: number,
  places: TripPlacesDocument,
  departureDate: string | null = null
): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    `/api/v2/trips/${encodeURIComponent(tripId)}`,
    {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify({ revision, stage: "places", result: places, departure_date: departureDate })
    },
    "장소를 저장하지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

// 확정한 단계로 다음 단계를 실행한다. days를 넣으면 그 일차만 다시 계산한다(실패한 날 다시 만들기)
export function confirmTripStage(
  tripId: string,
  stage: "places" | "routes",
  revision: number,
  days: number[] | null = null
): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    `/api/v2/trips/${encodeURIComponent(tripId)}/stages/${stage}/confirm`,
    { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ revision, days }) },
    "다음 단계를 시작하지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

// 실패한 실행을 같은 단계·일차로 다시 실행한다
export function retryTripRun(tripId: string, runId: string, revision: number): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    `/api/v2/trips/${encodeURIComponent(tripId)}/runs/${encodeURIComponent(runId)}/retry`,
    { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ revision }) },
    "다시 시도하지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

// 입력 화면에서 일차별 활동 가능 시간과 이동만 하는 날을 미리 판정한다
export function checkTripDays(period: TripPeriodRequest, signal?: AbortSignal): Promise<TripDay[]> {
  return requestJson<TripDay[]>(
    "/api/v2/trip-days",
    { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(period), signal },
    "여행 기간을 확인하지 못했어요."
  );
}

export function listAirportDirectory(signal?: AbortSignal): Promise<AirportDirectoryItem[]> {
  return requestJson<AirportDirectoryItem[]>(
    "/api/v2/airports",
    { method: "GET", signal },
    "공항 목록을 불러오지 못했어요."
  );
}
