import { accessToken } from "./lib/auth";
import type { TripDraft } from "./lib/tripDraft";
import type {
  AiCredits,
  AirportDirectoryItem,
  ManualAiSettings,
  MyTrips,
  RegionRestaurants,
  RestaurantDetail,
  RestaurantRegionCounts,
  RestaurantReviewSample,
  RouteRunProblem,
  SavedRestaurants,
  TripCreateRequest,
  TripDates,
  TripDay,
  TripPeriodRequest,
  TripPhotos,
  TripPlacesDocument,
  TripRestaurantCandidate,
  TripRouteEditDay,
  TripRun,
  TripWithRun
} from "./types";

const API_BASE_URL = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "").replace(/\/+$/, "");

function buildApiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

// 새 API(/api/v2)

const JSON_HEADERS = {
  "Content-Type": "application/json"
};

// 서버가 직접 만든 검증 문구(모델 검증에서 낸 한국어 문구)에 붙는 머리
const VALUE_ERROR_PREFIX = "Value error, ";

const CONNECTION_ERROR = "서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.";

// 서버가 실패로 답한 요청. 화면에 보여 줄 문구와 함께 상태 번호를 담는다(없는 여행 404처럼 경우를 가려야 할 때 쓴다).
// 서버에 닿지 못한 요청은 상태 번호가 없어 그냥 Error다
export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// 새 API의 오류 응답에서 화면에 보여 줄 문구를 만든다.
// 입력 검증 오류(422)는 항목마다 문구가 온다. 서버가 직접 만든 한국어 검증 문구만 보여 주고,
// 형식 오류(잘린 주소의 UUID 등)처럼 기본으로 오는 영어 문구는 그 요청의 실패 문구로 대신한다
async function toApiError(response: Response, fallbackMessage: string): Promise<ApiError> {
  const text = await response.text();

  try {
    const detail = (JSON.parse(text) as { detail?: unknown }).detail;

    if (typeof detail === "string") {
      return new ApiError(detail, response.status);
    }

    if (Array.isArray(detail)) {
      const messages = detail
        .map((item: { msg?: unknown }) =>
          typeof item.msg === "string" && item.msg.startsWith(VALUE_ERROR_PREFIX) ? item.msg.slice(VALUE_ERROR_PREFIX.length) : ""
        )
        .filter((message) => message.length > 0);
      if (messages.length > 0) {
        return new ApiError(messages.join(" "), response.status);
      }
    }
  } catch {
    // 서버 앞단의 오류처럼 JSON이 아닌 응답
  }

  return new ApiError(fallbackMessage, response.status);
}

// 서버에 요청을 보낸다. 서버가 실패로 답하면 화면에 보여 줄 문구로 ApiError를 던진다
async function request(path: string, init: RequestInit, fallbackMessage: string): Promise<Response> {
  // 로그인했으면 서버가 누구의 요청인지 알 수 있게 로그인 토큰을 함께 보낸다
  const headers = new Headers(init.headers);
  const token = await accessToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  let response: Response;
  try {
    response = await fetch(buildApiUrl(path), { ...init, headers });
  } catch (error) {
    // 화면을 떠나 멈춘 요청은 부른 쪽이 거르도록 그대로 넘긴다
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    // 서버가 꺼져 있거나 인터넷이 끊기면 브라우저가 영어 오류(Failed to fetch)를 던진다
    throw new Error(CONNECTION_ERROR);
  }

  if (!response.ok) {
    throw await toApiError(response, fallbackMessage);
  }

  return response;
}

async function requestJson<T>(path: string, init: RequestInit, fallbackMessage: string): Promise<T> {
  const response = await request(path, init, fallbackMessage);
  return (await response.json()) as T;
}

export function createTrip(payload: TripCreateRequest): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    "/api/v2/trips",
    { method: "POST", headers: JSON_HEADERS, body: JSON.stringify(payload) },
    "여행을 만들지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

// 직접 일정 만들기: 초안(지역·날짜·장소 문서)을 처음 저장할 때 그 내용으로 여행을 만든다. 실행은 없다
export function createManualTrip(draft: TripDraft): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    "/api/v2/trips/manual",
    {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({
        prefecture: draft.prefecture,
        entry_date: draft.dates?.entry_date ?? null,
        departure_date: draft.dates?.departure_date ?? null,
        places: draft.places
      })
    },
    "일정을 저장하지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

// 내 여행: 로그인한 계정의 여행을 최근에 고친 순으로 offset부터 limit개와 전체 수
export function listMyTrips(offset: number, limit: number, signal?: AbortSignal): Promise<MyTrips> {
  const query = new URLSearchParams({ offset: String(offset), limit: String(limit) });
  return requestJson<MyTrips>(`/api/v2/trips?${query}`, { method: "GET", signal }, "내 여행을 불러오지 못했어요.");
}

// AI 플래닝 남은 횟수. 아직 쓴 적이 없으면 가입 횟수, 날짜가 바뀌었으면 채운 뒤의 횟수다
export function getAiCredits(): Promise<AiCredits> {
  return requestJson<AiCredits>("/api/v2/ai-credits", { method: "GET" }, "AI 플래닝 횟수를 불러오지 못했어요.");
}

// 여행을 지운다. 찜한 식당과 실행 기록도 함께 지워진다. AI가 만드는 중이면 서버가 거절한다
export async function deleteTrip(tripId: string): Promise<void> {
  await request(
    `/api/v2/trips/${encodeURIComponent(tripId)}`,
    { method: "DELETE" },
    "여행을 지우지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

export function getTrip(tripId: string, signal?: AbortSignal): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    `/api/v2/trips/${encodeURIComponent(tripId)}`,
    { method: "GET", signal },
    "여행 정보를 불러오지 못했어요."
  );
}

// 여행 화면 카드의 장소 사진. 사진을 저장해 두지 않은 장소는 서버가 이때 Google에서 받아 저장한다
export function getTripPhotos(tripId: string, signal?: AbortSignal): Promise<TripPhotos> {
  return requestJson<TripPhotos>(
    `/api/v2/trips/${encodeURIComponent(tripId)}/photos`,
    { method: "GET", signal },
    "사진을 불러오지 못했어요."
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
// 직접 일정에서 날짜를 정하거나 바꿨으면(일차를 더하거나 빼 출국일이 바뀐 경우 포함) 그 날짜(tripDates)를,
// AI 창에서 동선을 만들면 AI 설정(aiSettings)을 함께 보낸다
export function saveTripPlaces(
  tripId: string,
  revision: number,
  places: TripPlacesDocument,
  tripDates: TripDates | null = null,
  aiSettings: ManualAiSettings | null = null
): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    `/api/v2/trips/${encodeURIComponent(tripId)}`,
    {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify({ revision, stage: "places", result: places, trip_dates: tripDates, ai_settings: aiSettings })
    },
    "장소를 저장하지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

// 고친 동선(날짜별 방문 순서와 식사)을 저장한다. 문서 단계가 동선으로 돌아가고, 시간표가 있으면 다시 만들 날도 돌려준다
export function saveTripRoutes(tripId: string, revision: number, days: TripRouteEditDay[]): Promise<TripWithRun> {
  return requestJson<TripWithRun>(
    `/api/v2/trips/${encodeURIComponent(tripId)}`,
    { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify({ revision, stage: "routes", days }) },
    "동선을 저장하지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

// 음식점 후보 묶음: 식사 후보(동선의 식당 바꾸기), 장소 페이지의 주변 식당(바 포함), 주변 카페
export type RestaurantCandidateGroup = "meal" | "restaurant" | "cafe";

export interface RestaurantCandidateQuery {
  // 찾는 중심(식사 기준 장소나 관광지) 좌표
  latitude: number;
  longitude: number;
  radiusM: number;
  group: RestaurantCandidateGroup;
  // 그날 영업 구간을 볼 날짜. 날짜를 정하지 않은 직접 일정이면 null
  travelDate: string | null;
  // 식사 시작 시각(HH:MM 또는 HH:MM:SS)과 소요 시간(분). 주면 식당마다 식사 판정이 붙는다
  meal: { start: string; minutes: number } | null;
}

// 중심 반경 안에서 후보 묶음에 드는 DB 음식점을 거리순으로 받는다(DB만 조회). 날짜를 주면 그날 영업 구간이 붙는다
export function listRestaurantCandidates(
  query: RestaurantCandidateQuery,
  signal?: AbortSignal
): Promise<TripRestaurantCandidate[]> {
  const params = new URLSearchParams({
    latitude: String(query.latitude),
    longitude: String(query.longitude),
    radius_m: String(query.radiusM),
    group: query.group
  });
  if (query.travelDate !== null) {
    params.set("travel_date", query.travelDate);
  }
  if (query.meal !== null) {
    params.set("meal_start", query.meal.start);
    params.set("meal_minutes", String(query.meal.minutes));
  }
  return requestJson<TripRestaurantCandidate[]>(
    `/api/v2/restaurant-candidates?${params.toString()}`,
    { method: "GET", signal },
    "주변 식당을 불러오지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

// 확정한 단계로 다음 단계를 실행한다. days를 넣으면 그 일차를 다시 계산한다(실패한 날 다시 만들기, 그날 다시 최적화).
// 다음 단계 결과가 있으면 서버가 앞 단계 결과가 바뀐 날(changed_days)을 더해 함께 다시 계산한다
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

// 직접 일정의 AI 창: 저장한 장소와 창에 넣은 AI 설정으로 AI 동선을 만들 수 없는 이유를 미리 받는다(없으면 빈 목록).
// 시각을 다 고르기 전(null)에는 시각과 상관없는 이유만 받는다
export function checkAiRoute(tripId: string, aiSettings: ManualAiSettings | null, signal?: AbortSignal): Promise<RouteRunProblem[]> {
  return requestJson<RouteRunProblem[]>(
    `/api/v2/trips/${encodeURIComponent(tripId)}/ai-route-check`,
    { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ ai_settings: aiSettings }), signal },
    "동선을 만들 수 있는지 확인하지 못했어요. 잠시 후 다시 시도해 주세요."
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

// 식당 둘러보기 첫 화면의 큰 범위별·도도부현별 곳 수
export function getRestaurantRegionCounts(signal?: AbortSignal): Promise<RestaurantRegionCounts> {
  return requestJson<RestaurantRegionCounts>(
    "/api/v2/restaurant-regions",
    { method: "GET", signal },
    "식당 수를 불러오지 못했어요."
  );
}

// 식당 둘러보기 지역 화면의 식당 목록. 도도부현은 영어 이름(DB 값)이다
export function listRegionRestaurants(prefecture: string, signal?: AbortSignal): Promise<RegionRestaurants> {
  return requestJson<RegionRestaurants>(
    `/api/v2/restaurant-regions/${encodeURIComponent(prefecture)}`,
    { method: "GET", signal },
    "식당 목록을 불러오지 못했어요."
  );
}

// 식당 둘러보기의 식당 정보
export function getRestaurantDetail(restaurantId: string, signal?: AbortSignal): Promise<RestaurantDetail> {
  return requestJson<RestaurantDetail>(
    `/api/v2/restaurants/${encodeURIComponent(restaurantId)}`,
    { method: "GET", signal },
    "식당 정보를 불러오지 못했어요."
  );
}

// 여행에 찜한 식당. 찜은 여행 문서와 따로라 만드는 중에도 바꿀 수 있고, 바꾸면 찜한 식당 전체를 돌려받는다
export function listSavedRestaurants(tripId: string, signal?: AbortSignal): Promise<SavedRestaurants> {
  return requestJson<SavedRestaurants>(
    `/api/v2/trips/${encodeURIComponent(tripId)}/saved-restaurants`,
    { method: "GET", signal },
    "찜한 식당을 불러오지 못했어요."
  );
}

export function saveRestaurant(tripId: string, restaurantId: string): Promise<SavedRestaurants> {
  return requestJson<SavedRestaurants>(
    `/api/v2/trips/${encodeURIComponent(tripId)}/saved-restaurants/${encodeURIComponent(restaurantId)}`,
    { method: "PUT" },
    "찜하지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

export function unsaveRestaurant(tripId: string, restaurantId: string): Promise<SavedRestaurants> {
  return requestJson<SavedRestaurants>(
    `/api/v2/trips/${encodeURIComponent(tripId)}/saved-restaurants/${encodeURIComponent(restaurantId)}`,
    { method: "DELETE" },
    "찜을 해제하지 못했어요. 잠시 후 다시 시도해 주세요."
  );
}

// 메인 화면 식당 섹션의 후기. 부를 때마다 무작위로 고른다
export function listRestaurantReviewSamples(signal?: AbortSignal): Promise<RestaurantReviewSample[]> {
  return requestJson<RestaurantReviewSample[]>(
    "/api/v2/restaurant-review-samples",
    { method: "GET", signal },
    "식당 후기를 불러오지 못했어요."
  );
}
