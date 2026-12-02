export interface TripFormRequest {
  destination: string;
  duration: string;
  styles: string[];
  pace: string;
  desired_places: string[];
  hotel?: string | null;
}

export interface DraftDayGroup {
  day_index: number;
  place_queries: string[];
  reason: string;
}

export interface DraftPlan {
  all_place_queries: string[];
  hotel_query: string;
  arrival_airport_query: string;
  departure_airport_query: string;
  day_groups: DraftDayGroup[];
  rationale: string;
}

export interface OptimizedDayRoute {
  day_index: number;
  ordered_place_ids: string[];
  ordered_place_queries: string[];
  reason: string;
}

export interface DraftPlanResponse {
  status: "in_progress" | "failed" | "completed" | string;
  failed_node: string | null;
  errors: string[];
  trip_spec: Record<string, unknown> | null;
  draft_plan: DraftPlan | null;
  day_routes: Array<Record<string, unknown>>;
  optimized_day_routes: OptimizedDayRoute[];
  place_registry: Record<string, PlaceRegistryItem>;
  matrix_minutes_by_day: Record<string, unknown>;
}

export interface PlaceRegistryItem {
  query?: string;
  place_id?: string;
  display_name?: string;
  lat?: number;
  lng?: number;
  image_url?: string | null;
  place_type?: "hotel" | "attraction" | string;
  type?: "hotel" | "attraction" | string;
}

export interface CommunityPlaceMarker {
  google_place_id: string;
  display_name: string;
  lat: number;
  lng: number;
  address: string;
  prefecture?: string | null;
  label?: string | null;
  google_map_url: string;
  image?: string | null;
  image_url?: string | null;
}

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
}

export interface EditableDay {
  dayIndex: number;
  reason: string;
  places: string[];
  placeIds: string[];
  startPlaceId: string;
  endPlaceId: string;
  routePreview: string[];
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

// 여행 문서의 입력 중 화면이 쓰는 부분(기간과 지역). AI 계획·직접 일정 모두 있다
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

// 직접 일정 만들기: 기간·지역과 숙소·공항. 숙소·공항은 장소 문서에 들어간다
export interface ManualTripCreateRequest extends TripInput {
  hotel: SelectedPlace;
  entry_airport_code: string;
  departure_airport_code: string;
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
export interface TripMoveBlock {
  type: "move";
  title: string;
  start_at: string;
  end_at: string;
  minutes: number;
  description: string;
  is_estimated: boolean;
  source_duration_minutes: number | null;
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
}

export interface TripMealBlock extends Omit<TripVisitBlock, "type"> {
  type: "meal";
  meal_type: "lunch" | "dinner";
  restaurant_id: string | null;
}

export type TripScheduleBlock = TripMoveBlock | TripVisitBlock | TripMealBlock;

export interface TripDailyRoute {
  day: number;
  travel_date: string;
  transit_legs: TripTransitLeg[];
  daily_schedule: TripScheduleBlock[];
}

export interface TripDailyRouteInput {
  day: number;
  travel_date: string;
  start_at: string;
  end_by: string;
  move_only: boolean;
  start: TripRoutePlace;
  stops: TripRoutePlace[];
  end: TripRoutePlace;
}

// 시각은 일본 현지 시각(HH:MM:SS)
export interface TripSelectedMeal {
  meal_type: "lunch" | "dinner";
  // 식사 전에 방문한 관광지 수
  after_visit_count: number;
  estimated_start_time: string;
  duration_minutes: number;
  // 추천 식당이 없으면 null
  selected: {
    restaurant: { google_place_id: string; name: string; latitude: number; longitude: number };
    distance_m: number;
  } | null;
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

// 편집용 장소 문서(trips.places)의 관광지
export interface TripPlace {
  place_id: string;
  place_name: string;
  latitude: number;
  longitude: number;
  address: string;
  // A가 고른 관광지는 LLM이 정한 도시, 직접 추가한 관광지는 비어 있을 수 있다
  city: string | null;
  planned_activity: string;
  // 사용자가 요청한 장소이면 요청 번호
  request_id: string | null;
}

export interface TripDayPlaces {
  day: number;
  // 이동만 하는 날은 비어 있다
  places: TripPlace[];
}

// 문서의 단계 결과 중 화면에서 쓰는 부분
export interface TripPlacesDocument {
  days: TripDayPlaces[];
  // 숙소·공항은 입력에서 고른 장소와 같은 형식(장소 ID·이름·좌표·주소)
  hotel: SelectedPlace;
  arrival_airport: SelectedPlace;
  departure_airport: SelectedPlace;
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

export interface TripDocument {
  id: string;
  mode: "ai" | "manual";
  stage: TripStage;
  revision: number;
  input: TripInput;
  places: TripPlacesDocument | null;
  routes: TripRoutesResult | null;
  schedule: TripScheduleResult | null;
  created_at: string;
  updated_at: string;
}

export interface TripWithRun {
  trip: TripDocument;
  // 생성·확정·다시 시도 응답은 새 실행, 그 밖의 응답은 가장 최근 실행. 실행 기록이 없는 직접 일정은 null
  run: TripRun | null;
  status: TripStatus;
  // 여행 입력으로 계산한 일차별 날짜와 이동만 하는 날
  trip_days: TripDay[];
  // 확정을 기다리는 단계(장소·동선)에서 다음 단계 결과가 있으면, 확정할 때 다음 단계를 다시 만들 일차. 그 밖에는 null
  changed_days: number[] | null;
}
