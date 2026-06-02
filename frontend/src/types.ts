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
  pointType?: "airport" | "hotel" | "attraction";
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
