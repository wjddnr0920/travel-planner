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

export interface TripCreateRequest extends TripPeriodRequest {
  prefecture: string;
  pace: TripPace;
  style: TripStyle;
  visit_places: SelectedPlace[];
  reserved_hotel: SelectedPlace | null;
  entry_airport_code: string | null;
  departure_airport_code: string | null;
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

export interface TripRun {
  id: string;
  trip_id: string;
  status: RunStatus;
  stage: RunStage | null;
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
}

// 문서의 단계 결과 중 화면에서 쓰는 부분
export interface TripRoutesResult {
  daily_route_inputs: TripDailyRouteInput[];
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
  input: TripCreateRequest;
  places: Record<string, unknown> | null;
  routes: TripRoutesResult | null;
  schedule: TripScheduleResult | null;
  created_at: string;
  updated_at: string;
}

export interface TripWithRun {
  trip: TripDocument;
  // 생성 응답은 첫 실행, 조회 응답은 가장 최근 실행
  run: TripRun | null;
}
