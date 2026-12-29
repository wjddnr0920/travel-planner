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
  // 전체 일정 보기에서 몇 일차 장소인지. 있으면 날 색으로 찍고 관광지 핀에 몇 일차를 적는다(숙소·공항은 없음)
  day?: number;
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

export interface TripCreateRequest extends TripPeriodRequest {
  prefecture: string;
  pace: TripPace;
  style: TripStyle;
  visit_places: SelectedPlace[];
  reserved_hotel: SelectedPlace | null;
  entry_airport_code: string | null;
  departure_airport_code: string | null;
}

// 여행 날짜(YYYY-MM-DD). 입국일과 출국일은 함께 정한다
export interface TripDates {
  entry_date: string;
  departure_date: string;
}

// 입출국 시각과 하루 시작·끝 시각. 서버가 돌려주는 시각은 HH:MM:SS, 보낼 때는 HH:MM이어도 된다
export interface TripTimes {
  entry_time: string;
  departure_time: string;
  daily_start_time: string;
  daily_end_time: string;
}

// 여행 입력. AI 일정은 모두 정해져 있고, 직접 일정은 날짜·시각·페이스를 정하기 전까지 비어 있다
export type TripInput = { prefecture: string; pace: TripPace | null } & (
  | TripDates
  | { entry_date: null; departure_date: null }
) &
  (TripTimes | { entry_time: null; departure_time: null; daily_start_time: null; daily_end_time: null });

// AI 동선이나 시간표를 지금은 만들 수 없는 이유 하나. 종류로 고칠 곳(날짜·숙소·공항 고르기)을 잇는다
export interface TripProblem {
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

export type MealType = "lunch" | "dinner";

// 일시는 시간대 없는 일본 현지 일시
export interface TripDay {
  day: number;
  travel_date: string;
  start_at: string;
  end_by: string;
  move_only: boolean;
  // 그날 먹을 수 있는 끼니. 입출국 시각 때문에 첫날·마지막 날은 줄어든다
  meals: MealType[];
}

// 문서의 단계: AI 장소 계획 전, 일정(장소·순서·식당), 시간표까지 만들고 그 뒤로 일정을 고치지 않음
export type TripStage = "input" | "plan" | "schedule";
// 화면의 단계 페이지
export type TripPage = "plan" | "schedule";
export type RunStage = "places" | "routes" | "schedule";
export type RunStatus = "queued" | "running" | "succeeded" | "failed";
// 화면 상태: 실행 중·확인 대기·실패·완료
export type TripStatus = "running" | "review" | "failed" | "done";

export interface TripRun {
  id: string;
  trip_id: string;
  status: RunStatus;
  stage: RunStage;
  // 동선·시간표에서 만드는 일차. null이면 모든 일차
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

// 시간표의 출발지, 들른 곳과 식사, 도착지
export interface TripRouteVisit {
  place: TripRoutePlace;
  activity_type: "start" | "visit" | "meal" | "end";
  // 들르는 카페·바이면 종류
  food_kind: "cafe" | "bar" | null;
  // 식당·카페·바의 음식 종류(지도에 찍는 그림). 지도·검색으로 고른 곳은 null
  category: string | null;
  meal_type: MealType | null;
  // 식사 앞뒤 장소 중 식당에서 가까운 곳
  anchor_place_id: string | null;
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
    | "early_meal"
    | "late_meal"
    | "no_transit"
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
  // 대중교통 경로가 없는 구간인지. 추정이 아니면 택시 기준 시간이다. 이 칸이 생기기 전에 만든 시간표에는 없다
  no_transit?: boolean;
  // 여행 날짜의 시간표가 아직 없어 요일이 같은 가장 가까운 날짜의 시간표를 썼는지. 이 칸이 생기기 전에 만든 시간표에는 없다
  uses_current_timetable?: boolean;
  // Google 지도 길찾기 주소(대중교통 경로가 없는 구간이면 자동차 경로)
  directions_url: string;
  notices: TripScheduleNotice[];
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
  place_id: string;
  latitude: number;
  longitude: number;
  address: string;
  notices: TripScheduleNotice[];
}

// 식사. 추천 식당이 없으면 앞 장소 주변에서 먹는 것이라 그 장소다
export interface TripMealBlock extends Omit<TripVisitBlock, "type"> {
  type: "meal";
  meal_type: MealType;
}

export type TripScheduleBlock = TripMoveBlock | TripWaitBlock | TripVisitBlock | TripMealBlock;

export interface TripDailyRoute {
  day: number;
  travel_date: string;
  // 이 시간표를 만들 때 쓴 하루 끝 일시(출국일은 공항에 도착해야 하는 일시)
  source: { end_by: string };
  transit_legs: TripTransitLeg[];
  daily_schedule: TripScheduleBlock[];
}

// 식사의 식당. 지도·검색으로 고른 식당(DB에 없음)은 restaurant_id와 category가 null이다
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
  // 식사 시각을 보내지 않았으면(관광지의 주변 식당·카페) null
  meal_fit: TripMealFit | null;
  // 카드에 보여 줄 게시글·후기 수와 평가별 후기 수, 작은 사진 주소(사진이 없으면 null). 식당 둘러보기 목록과 같은 값이다
  post_count: number;
  review_count: number;
  sentiment_counts: Record<RestaurantSentiment, number>;
  photo_url: string | null;
}

// 머무는 시간(분). default는 장소를 넣을 때 채운 1시간이라 AI가 동선을 만들면 조사한 시간으로 바꾸고,
// user는 직접 고친 시간이라 늘 그대로 두며, ai는 AI가 정한 시간이다
export interface StopStay {
  minutes: number;
  source: "default" | "user" | "ai";
}

// 일정의 들를 곳: 관광지, 카페(카페·디저트·빵·화과자), 바
export interface VisitStop {
  // 화면과 저장 문서에서 이 칸을 가리키는 값. 옮기거나 고쳐도 그대로다
  id: string;
  kind: "attraction" | "cafe" | "bar";
  place_id: string;
  place_name: string;
  latitude: number;
  longitude: number;
  address: string;
  // AI가 고른 관광지는 LLM이 정한 도시, 직접 추가한 곳은 비어 있을 수 있다
  city: string | null;
  // 할 일. 비워 두면 동선을 만들 때 AI가 채운다. 카페·바는 비어 있다
  planned_activity: string;
  // 사용자가 요청한 장소이면 요청 번호
  request_id: string | null;
  // 카페·바이면 DB 음식점 ID. 지도·검색으로 고른 곳(DB에 없음)과 관광지는 null
  restaurant_id: string | null;
  // 카페·바이면 음식 종류(지도에 찍는 그림). 지도·검색으로 고른 곳과 관광지는 null
  category: string | null;
  // 장소 계획이 골랐는지 사용자가 넣었는지. 사용자가 넣은 곳은 AI가 되도록 빼지 않는다
  added_by: "ai" | "user";
  stay: StopStay;
}

// 일정의 점심·저녁. 하루에 하나씩만 둔다
export interface MealStop {
  id: string;
  kind: "meal";
  meal_type: MealType;
  // AI가 맞는 식당을 찾지 못했으면 null
  restaurant: TripMealRestaurant | null;
  // AI가 정한 시작 시각(HH:MM). 직접 넣었거나 그날을 고친 뒤에는 null
  planned_start: string | null;
  // 직접 고른 식당인지. AI가 동선을 다시 만들어도 그 끼니에 그대로 둔다
  chosen: boolean;
  stay: StopStay;
}

export type ItineraryStop = VisitStop | MealStop;

export interface ItineraryDay {
  day: number;
  // 들를 곳과 점심·저녁을 순서대로. 이 순서로 시간표를 만든다
  stops: ItineraryStop[];
  // AI가 동선에서 뺀 곳과 이유
  excluded: Array<{ place: VisitStop; reason: string }>;
  // AI가 넣지 못한 끼니와 이유
  missed_meals: Array<{ meal_type: MealType; reason: string }>;
  // AI가 이날 순서와 식당을 정한 적이 있는지
  ai_routed: boolean;
  // 마지막으로 AI 동선을 만들 때 이날만 실패했으면 그 이유. 장소와 순서는 실패하기 전 그대로다
  route_failure: string | null;
}

// 일정 문서: 일차별 장소·순서·식당과 숙소·공항
export interface TripItinerary {
  days: ItineraryDay[];
  // 직접 일정은 고르기 전까지 null이다
  hotel: SelectedPlace | null;
  arrival_airport: SelectedPlace | null;
  departure_airport: SelectedPlace | null;
  // AI 장소 계획의 기록. 직접 일정은 null
  ai_notes: {
    hotel_area: string;
    requested_places: Array<{ request_id: string; place_id: string }>;
    requested_place_exclusions: Array<{ request_id: string; place_name: string; reason: string }>;
  } | null;
}

// 먹고 마시는 곳의 종류: 식당(끼니), 카페(카페·디저트·빵·화과자), 바
export type FoodKind = "restaurant" | "cafe" | "bar";

export interface TripScheduleResult {
  daily_routes: TripDailyRoute[];
  failed_schedule_days: FailedDay[];
}

export interface TripDocument {
  id: string;
  mode: "ai" | "manual";
  stage: TripStage;
  revision: number;
  input: TripInput;
  // AI 장소 계획이 끝나기 전에는 null
  itinerary: TripItinerary | null;
  // AI로 동선을 최적화한 적이 있는지. 권할 다음 행동(파란 버튼)과 흐름 표시에만 쓴다
  ai_routed: boolean;
  schedule: TripScheduleResult | null;
  created_at: string;
  updated_at: string;
}

export interface TripWithRun {
  trip: TripDocument;
  // 생성·만들기·다시 시도 응답은 새 실행, 그 밖의 응답은 가장 최근 실행. 실행 기록이 없는 직접 일정은 null
  run: TripRun | null;
  status: TripStatus;
  // 일차별 날짜·활동 시간·이동만 하는 날·끼니. 날짜나 입출국 시각을 정하지 않은 직접 일정은 null
  trip_days: TripDay[] | null;
  // 시간표가 지금 일정과 다르거나 시간표를 만들지 못한 날. 시간표가 없으면 null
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

// 식당 둘러보기 첫 화면과 메인 화면의 곳 수. 영업 중이고 종류가 정해진 식당만 센다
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

// 식당 둘러보기 목록의 식당 하나
export interface RegionRestaurant {
  restaurant_id: string;
  name: string;
  // 도도부현(DB의 영어 이름)
  prefecture: string;
  // 도시(DB의 영어 이름). 도시를 모르는 곳은 null
  city: string | null;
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

// 식당 둘러보기의 식당 목록(전국 또는 도도부현 하나). 식당이 없는 지역이면 비어 있다
export interface RegionRestaurants {
  restaurants: RegionRestaurant[];
}

// 일정 지도에 겹쳐 보는 식당 하나. 지도에 찍고 거르는 데 필요한 것만 있다
export interface MapRestaurant {
  restaurant_id: string;
  name: string;
  // 큰 범위(식당, 이자카야·바, 카페·디저트)
  scope: string;
  category: string;
  latitude: number;
  longitude: number;
}

// 일정 지도에 겹쳐 보는 전국 식당. 지도에 보이는 곳이면 도도부현과 상관없이 보여 준다
export interface MapRestaurants {
  restaurants: MapRestaurant[];
}

// 일정 지도의 장소 검색 결과 중 DB에 있는 우리 식당 하나
export interface MatchedRestaurant extends MapRestaurant {
  // Google 장소 ID. 검색 결과와 이 식당을 잇는다
  google_place_id: string;
  address: string;
  // 평가가 있는 게시글(후기) 수. 게시글만 있고 후기가 없으면 0
  review_count: number;
}

// 장소 ID로 찾은 우리 식당. DB에 없는 장소는 빠진다
export interface RestaurantMatches {
  restaurants: MatchedRestaurant[];
}

// 여행에 찜한 식당 하나. 일정 화면 찜한 식당의 카드와, 일차에 넣을 때 만드는 칸에 쓴다
export interface SavedRestaurant {
  restaurant_id: string;
  // Google 장소 ID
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

// 식당이 나온 게시글 하나. 평가가 없는 글은 평가와 문장이 null이다.
// 원문 게시글 주소는 원문 링크를 보여 주지 않는 서버(배포용)에서 null이다
export interface RestaurantPost {
  post_url: string | null;
  sentiment: RestaurantSentiment | null;
  text: string | null;
}

// 식당 둘러보기의 식당 정보
export interface RestaurantDetail {
  restaurant_id: string;
  // Google 장소 ID. 일정 화면에서 이 식당을 일차에 넣을 때 쓴다
  google_place_id: string;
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
  // 원문 링크를 보여 주지 않는 서버(배포용)에서는 null
  post_url: string | null;
}
