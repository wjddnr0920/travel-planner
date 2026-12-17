export interface AirportDirectoryItem {
  airport_code: string;
  airport_name: string;
  prefecture?: string | null;
  service_area?: string | null;
  google_place_id?: string | null;
  lat?: number | null;
  lng?: number | null;
  address?: string | null;
  airlines: string[];
}

export interface PlanRoutePoint {
  placeId: string;
  placeName: string;
  lat: number;
  lng: number;
  pointType?: "airport" | "hotel" | "attraction" | "restaurant";
  // 식당의 음식 종류. 있으면 음식 그림으로 찍고, 지도에서 직접 고른 식당처럼 없으면 주황 식당 핀으로 찍는다
  category?: string | null;
}

// 새 API(/api/v2)의 여행 입력·문서·실행 타입. 칸 이름은 백엔드 모델과 같다

export interface SelectedPlace {
  place_name: string;
  place_id: string;
  latitude: number;
  longitude: number;
  address: string;
}

// 날짜는 YYYY-MM-DD, 시각은 HH:MM(일본 현지)
export interface TripPeriodRequest {
  entry_date: string;
  entry_time: string;
  departure_date: string;
  departure_time: string;
  daily_start_time: string;
  daily_end_time: string;
}

export type TripPace = "널널" | "빼곡";
export type TripStyle = "근교 위주" | "도시 위주" | "균형 있게";

// AI 계획 여행 문서의 입력 중 화면이 쓰는 부분(기간과 지역)
export interface TripInput extends TripPeriodRequest {
  prefecture: string;
}

export interface TripCreateRequest extends TripInput {
  pace: TripPace;
  style: TripStyle;
  visit_places: SelectedPlace[];
  reserved_hotel: SelectedPlace | null;
  entry_airport_code: string | null;
  departure_airport_code: string | null;
}

// 직접 일정의 여행 날짜(YYYY-MM-DD). 입출국 시각은 AI 설정에 둔다
export interface TripDates {
  entry_date: string;
  departure_date: string;
}

// 직접 일정의 AI 창에서 받는 값. 서버가 돌려주는 시각은 HH:MM:SS, 보낼 때는 HH:MM이어도 된다
export interface ManualAiSettings {
  entry_time: string;
  departure_time: string;
  daily_start_time: string;
  pace: TripPace;
}

// 직접 일정 만들기의 여행 입력: 지역과, 정했으면 입국일·출국일과 AI 설정. 두 날짜는 함께 정하거나 둘 다 비어 있다.
// 숙소·공항은 장소 문서에 둔다
export type ManualTripInput = {
  prefecture: string;
  ai_settings: ManualAiSettings | null;
} & (TripDates | { entry_date: null; departure_date: null });

// 직접 일정으로 AI 동선을 만들 수 없는 이유 하나(AI 창). 종류로 고칠 곳(날짜·숙소·공항 고르기)을 잇는다
export interface RouteRunProblem {
  kind:
    | "missing_dates"
    | "too_many_days"
    | "missing_hotel"
    | "missing_arrival_airport"
    | "missing_departure_airport"
    | "no_places"
    | "invalid_times"
    | "move_only_places"
    | "too_many_restaurants"
    | "unfit_restaurants";
  message: string;
}

// 일시는 시간대 없는 일본 현지 일시
export interface TripDay {
  day: number;
  travel_date: string;
  start_at: string;
  end_by: string;
  move_only: boolean;
}

export type TripStage = "input" | "places" | "routes" | "schedule";
export type RunStage = "places" | "routes" | "schedule";
export type RunStatus = "queued" | "running" | "succeeded" | "failed";
// 화면 상태: 실행 중·확인 대기·실패·완료
export type TripStatus = "running" | "review" | "failed" | "done";

export interface TripRun {
  id: string;
  trip_id: string;
  status: RunStatus;
  stage: RunStage;
  // B·C에서 다시 계산하는 일차. null이면 모든 일차
  days: number[] | null;
  done_days: number | null;
  total_days: number | null;
  error: string | null;
  // 이 실행에 AI 플래닝 횟수를 썼는지. 실패해서 서버가 돌려줬으면 false로 바뀐다
  // (실패했는데 true면 오늘 무료 횟수를 다 써서 돌려받지 못한 것이다). 시간표는 횟수를 쓰지 않는다
  charged: boolean;
  base_revision: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface FailedDay {
  day: number;
  reason: string;
}

export interface TripRoutePlace {
  place_type: "attraction" | "hotel" | "airport" | "restaurant";
  place_name: string;
  place_id: string;
  latitude: number;
  longitude: number;
  address: string;
  planned_activity: string | null;
}

export interface TripRouteVisit {
  place: TripRoutePlace;
  activity_type: "start" | "visit" | "meal" | "end";
}

export interface TripTransitLeg {
  origin: TripRouteVisit;
  destination: TripRouteVisit;
  move_skipped: boolean;
}

// 시간표 블록의 일시는 시간대가 붙은 ISO 문자열
// 시간표 블록에 붙는 사실 안내. notice는 실제로 어긋나는 사실, check는 정보가 불확실해 확인이 필요함
export interface TripScheduleNotice {
  kind:
    | "closed_on_arrival"
    | "closes_during"
    | "late_departure"
    | "airport_deadline"
    | "late_meal"
    | "hours_unknown"
    | "estimated_move"
    | "no_restaurant";
  level: "notice" | "check";
  message: string;
  over_minutes: number | null;
}

export interface TripMoveBlock {
  type: "move";
  title: string;
  start_at: string;
  end_at: string;
  minutes: number;
  description: string;
  // 1인 요금(엔). 요금을 모르면 null이고, 요금을 저장하기 전에 만든 시간표에는 없다
  fare_yen?: number | null;
  is_estimated: boolean;
  // Google 지도 대중교통 길찾기 주소
  directions_url: string;
  // 안내를 붙이기 전에 만든 시간표에는 없다
  notices?: TripScheduleNotice[];
}

// 일찍 도착해 관람·식사 시작까지 기다리는 시간(식사는 계획 시각, 관광지는 여는 시각까지)
export interface TripWaitBlock {
  type: "wait";
  title: string;
  start_at: string;
  end_at: string;
  minutes: number;
  description: string;
}

export interface TripVisitBlock {
  type: "visit";
  title: string;
  start_at: string;
  end_at: string;
  minutes: number;
  description: string;
  place_id: string;
  latitude: number;
  longitude: number;
  address: string;
  // 안내를 붙이기 전에 만든 시간표에는 없다
  notices?: TripScheduleNotice[];
}

export interface TripMealBlock extends Omit<TripVisitBlock, "type"> {
  type: "meal";
  meal_type: "lunch" | "dinner";
  // DB 음식점 ID. 식당이 없거나 지도에서 직접 지정한 식당이면 null
  restaurant_id: string | null;
}

export type TripScheduleBlock = TripMoveBlock | TripWaitBlock | TripVisitBlock | TripMealBlock;

export interface TripDailyRoute {
  day: number;
  travel_date: string;
  // 이 시간표를 만든 식사 계획
  selected_meals: TripSelectedMeal[];
  transit_legs: TripTransitLeg[];
  daily_schedule: TripScheduleBlock[];
}

export interface TripDailyRouteInput {
  day: number;
  travel_date: string;
  start_at: string;
  end_by: string;
  // 종료 시각이 반드시 지킬 마감(출국일의 공항 도착 마감)이면 true, 넘겨도 되는 권장 시각이면 false
  end_time_is_strict: boolean;
  move_only: boolean;
  start: TripRoutePlace;
  stops: TripRoutePlace[];
  end: TripRoutePlace;
}

// 식사의 식당. 지도에서 직접 지정한 식당(DB에 없음)은 restaurant_id와 category가 null이다
export interface TripMealRestaurant {
  restaurant_id: string | null;
  google_place_id: string;
  name: string;
  latitude: number;
  longitude: number;
  address: string;
  // 음식 종류(지도에 찍는 그림)
  category: string | null;
}

// 음식점 후보 조회의 식사 판정: 식사 시간 내내 영업, 영업시간 미확인, 그 시간에 영업 안 함
export type TripMealFit = "open" | "unknown" | "closed";

// 음식점 후보 조회 항목(기준 좌표 반경 안의 DB 음식점, 거리순)
export interface TripRestaurantCandidate {
  restaurant: TripMealRestaurant & {
    restaurant_id: string;
    category: string;
    label: string | null;
    // 그날 0시 기준 분 단위 영업 구간(자정을 넘으면 1440 이상). 영업시간 미확인이면 null
    opening_intervals: Array<[number, number]> | null;
  };
  distance_m: number;
  // 식사 시각을 보내지 않았으면(장소 페이지의 주변 식당 보기) null
  meal_fit: TripMealFit | null;
  // 카드에 보여 줄 게시글·후기 수와 평가별 후기 수, 작은 사진 주소(사진이 없으면 null). 식당 둘러보기 목록과 같은 값이다
  post_count: number;
  review_count: number;
  sentiment_counts: Record<RestaurantSentiment, number>;
  photo_url: string | null;
}

// 시각은 일본 현지 시각(HH:MM:SS)
export interface TripSelectedMeal {
  meal_type: "lunch" | "dinner";
  // 식사 전에 방문한 관광지 수
  after_visit_count: number;
  // 음식점을 찾는 기준 장소(출발지·방문하는 관광지·도착지)
  anchor_place_id: string;
  estimated_start_time: string;
  duration_minutes: number;
  // DB 음식점 ID. 식당이 없거나 지도에서 직접 지정한 식당이면 null
  restaurant_id: string | null;
  // 식당이 없으면 null
  selected: {
    restaurant: TripMealRestaurant;
    // 기준 장소에서 식당까지의 직선거리(m)
    distance_m: number;
  } | null;
  // 사용자가 고른 식당이면 true. 그날을 다시 계산할 때 조건이 맞으면 유지한다
  pinned: boolean;
  // 그날을 다시 계산하며 고른 식당을 유지하지 못했을 때의 안내(식당 이름과 이유)
  released_pin_note: string | null;
}

export interface TripOptimizedRoute {
  ordered_place_ids: string[];
  excluded_places: Array<{ place_id: string; reason: string }>;
  unallocated_meals: Array<{ meal_type: "lunch" | "dinner"; reason: string }>;
}

export interface TripAssignedDailyPlan {
  daily_input: TripDailyRouteInput;
  optimized_route: TripOptimizedRoute;
  selected_meals: TripSelectedMeal[];
}

// 동선 편집 저장 형식. 날짜별 방문 순서와 식사만 보내고 나머지는 서버가 저장된 동선에서 가져온다.
// 식당은 DB 음식점이면 ID, 지도에서 직접 지정한 식당이면 장소를 보내고, 식당 없이면 null
export type TripRestaurantChoice = { restaurant_id: string } | { place: SelectedPlace };

export interface TripMealEdit {
  meal_type: "lunch" | "dinner";
  anchor_place_id: string;
  after_visit_count: number;
  restaurant: TripRestaurantChoice | null;
}

export interface TripRouteEditDay {
  day: number;
  ordered_place_ids: string[];
  meals: TripMealEdit[];
}

// 편집용 장소 문서(trips.places)의 관광지
export interface TripPlace {
  place_id: string;
  place_name: string;
  latitude: number;
  longitude: number;
  address: string;
  // A가 고른 관광지는 LLM이 정한 도시, 직접 추가한 관광지는 비어 있을 수 있다
  city: string | null;
  // 관광지 또는 먹고 마시는 곳(식당·카페·바). 식당은 동선을 만들 때 그날 끼니로 고정한다
  kind: "attraction" | FoodKind;
  planned_activity: string;
  // 사용자가 요청한 장소이면 요청 번호
  request_id: string | null;
  // 먹고 마시는 곳이면 DB 음식점 ID. 지도·검색으로 고른 곳(DB에 없음)과 관광지는 null
  restaurant_id: string | null;
  // 먹고 마시는 곳이면 음식 종류(지도에 찍는 그림). 지도·검색으로 고른 곳과 관광지는 null
  category: string | null;
}

// 먹고 마시는 곳의 종류: 식당(끼니), 카페(카페·디저트·빵·화과자), 바
export type FoodKind = "restaurant" | "cafe" | "bar";

export interface TripDayPlaces {
  day: number;
  // 동선 페이지의 순서. 이동만 하는 날은 비어 있다
  places: TripPlace[];
  // 직접 일정에서 동선 페이지의 앞으로·뒤로로 순서를 바꾼 날. 이 표시가 생기기 전에 저장한 문서에는 없다(바꾸지 않은 날)
  custom_order?: boolean;
}

// 문서의 단계 결과 중 화면에서 쓰는 부분
export interface TripPlacesDocument {
  days: TripDayPlaces[];
  // 숙소·공항은 입력에서 고른 장소와 같은 형식(장소 ID·이름·좌표·주소).
  // AI 계획은 항상 있고, 직접 일정은 고르기 전까지 null이다
  hotel: SelectedPlace | null;
  arrival_airport: SelectedPlace | null;
  departure_airport: SelectedPlace | null;
  // A의 기록. 직접 일정 만들기는 null
  ai_notes: {
    hotel_area: string;
    hotel_reason: string;
    // 사용자가 요청한 장소(요청 번호와 장소 ID)
    requested_places: Array<{ request_id: string; place_id: string }>;
    requested_place_exclusions: Array<{ request_id: string; place_name: string; reason: string }>;
  } | null;
}

export interface TripRoutesResult {
  daily_route_inputs: TripDailyRouteInput[];
  assigned_daily_plans: TripAssignedDailyPlan[];
  failed_route_days: FailedDay[];
}

export interface TripScheduleResult {
  daily_routes: TripDailyRoute[];
  failed_schedule_days: FailedDay[];
}

interface TripDocumentBase {
  id: string;
  stage: TripStage;
  revision: number;
  places: TripPlacesDocument | null;
  routes: TripRoutesResult | null;
  schedule: TripScheduleResult | null;
  created_at: string;
  updated_at: string;
}

// AI 계획과 직접 일정은 여행 입력이 다르다
export type TripDocument =
  | (TripDocumentBase & { mode: "ai"; input: TripInput })
  | (TripDocumentBase & { mode: "manual"; input: ManualTripInput });

export interface TripWithRun {
  trip: TripDocument;
  // 생성·확정·다시 시도 응답은 새 실행, 그 밖의 응답은 가장 최근 실행. 실행 기록이 없는 직접 일정은 null
  run: TripRun | null;
  status: TripStatus;
  // AI 계획의 여행 입력으로 계산한 일차별 날짜와 이동만 하는 날. 입출국 시각이 없는 직접 일정은 null
  trip_days: TripDay[] | null;
  // 확정을 기다리는 단계(장소·동선)에서 다음 단계 결과가 있으면, 확정할 때 다음 단계를 다시 만들 일차. 그 밖에는 null
  changed_days: number[] | null;
}

// 내 여행 목록의 한 쪽: 최근에 고친 순의 여행과 내 여행 전체 수(쪽 수를 계산한다)
export interface MyTrips {
  trips: TripWithRun[];
  total: number;
}

// 오늘 남은 AI 플래닝 횟수(balance)와 무료 횟수(free_left), AI로 만들 수 있는 여행의 최대 일수.
// 무료 횟수는 동선이 실패한 날만 다시 만들거나 실패한 실행에 쓴 횟수를 돌려받을 때 하나씩 준다. 시간표는 둘 다 쓰지 않는다.
// 횟수를 세지 않는 계정(마스터)은 unlimited이고 남은 횟수가 없다. 최대 일수는 모든 계정이 같다
export type AiCredits = (
  | { unlimited: true; balance: null; free_left: null }
  | { unlimited: false; balance: number; free_left: number }
) & { max_trip_days: number };

// 식당 둘러보기 첫 화면(지역 고르기)의 곳 수. 영업 중이고 종류가 정해진 식당만 센다
export interface RestaurantRegionCounts {
  // 큰 범위(식당, 이자카야·바, 카페·디저트)별 곳 수
  scope_counts: Record<string, number>;
  // 도도부현(영어 이름)별 곳 수. 식당이 없는 도도부현은 빠진다
  prefecture_counts: Record<string, number>;
  // 음식 종류별 곳 수. 식당이 없는 종류는 빠진다
  category_counts: Record<string, number>;
}

// 장소 사진: 서버가 Supabase Storage에 저장한 사진의 공개 주소와 출처
export interface PlacePhoto {
  // 카드에 보여 줄 작은 사진(긴 쪽 480px)
  small_url: string;
  // 식당 정보·크게 보기 창에 보여 줄 큰 사진(긴 쪽 1000px)
  large_url: string;
  // 사진을 찍은 사람(Google 표시 이름)과 프로필 링크
  author_name: string | null;
  author_uri: string | null;
  // 사진 원본을 보는 Google 지도 링크
  google_maps_uri: string | null;
}

// 여행 화면 카드의 장소 사진. 장소 ID별 사진이고, 사진이 없거나 아직 받지 못한 장소는 null
export interface TripPhotos {
  photos: Record<string, PlacePhoto | null>;
}

// 후기 평가
export type RestaurantSentiment = "만족" | "보통" | "불만족";

// 식당 둘러보기 지역 화면 목록의 식당 하나
export interface RegionRestaurant {
  restaurant_id: string;
  name: string;
  // 큰 범위(식당, 이자카야·바, 카페·디저트)
  scope: string;
  category: string;
  latitude: number;
  longitude: number;
  // 이 식당이 나온 게시글 수. 평가가 없는 글도 센다
  post_count: number;
  // 평가가 있는 게시글(후기) 수
  review_count: number;
  sentiment_counts: Record<RestaurantSentiment, number>;
  // 카드에 보여 줄 작은 사진 주소. 사진이 없으면 null
  photo_url: string | null;
}

// 식당 둘러보기 지역 화면의 식당 목록. 식당이 없는 지역이면 비어 있다
export interface RegionRestaurants {
  restaurants: RegionRestaurant[];
}

// 여행에 찜한 식당 하나. 장소 페이지 찜한 식당 칸의 카드와, 일차에 넣을 때 만드는 장소에 쓴다
export interface SavedRestaurant {
  restaurant_id: string;
  // Google 장소 ID(장소 문서의 장소 ID가 된다)
  google_place_id: string;
  name: string;
  address: string;
  // 큰 범위(식당, 이자카야·바, 카페·디저트)
  scope: string;
  category: string;
  latitude: number;
  longitude: number;
  // 카드 사진과 출처. 사진이 없으면 null
  photo: PlacePhoto | null;
}

// 여행에 찜한 식당(찜한 순서). 여행 문서와 따로 저장해 만드는 중에도 바꿀 수 있다
export interface SavedRestaurants {
  restaurants: SavedRestaurant[];
}

// 식당 정보의 요일 하나(일요일=0). 영업 구간은 그 요일 0시 기준 분이고, 자정을 넘기면 끝 분이 1,440보다 크다
export interface RestaurantOpeningDay {
  day_of_week: number;
  status: "open" | "closed" | "unknown";
  intervals: Array<[number, number]>;
}

// 식당이 나온 게시글 하나. 평가가 없는 글은 평가와 문장이 null이다
export interface RestaurantPost {
  post_url: string;
  sentiment: RestaurantSentiment | null;
  text: string | null;
}

// 식당 둘러보기의 식당 정보
export interface RestaurantDetail {
  restaurant_id: string;
  name: string;
  // 도도부현(DB의 영어 이름)
  prefecture: string;
  scope: string;
  category: string;
  address: string;
  google_map_url: string;
  latitude: number;
  longitude: number;
  // 일요일부터 요일순. 영업시간을 모르는 요일은 상태가 unknown이다
  opening_hours: RestaurantOpeningDay[];
  // 최신 글이 먼저다
  posts: RestaurantPost[];
  // 맨 위에 보여 줄 사진과 출처. 사진이 없으면 null
  photo: PlacePhoto | null;
}

// 메인 화면 식당 섹션에 흘려 보여 주는 후기 하나. 서버가 부를 때마다 식당마다 하나씩 무작위로 고른다(불만족은 빠진다)
export interface RestaurantReviewSample {
  restaurant_id: string;
  name: string;
  // 도도부현(DB의 영어 이름)
  prefecture: string;
  category: string;
  sentiment: Exclude<RestaurantSentiment, "불만족">;
  text: string;
  post_url: string;
}
