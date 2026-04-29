import type { AirportDirectoryItem, CommunityPlaceMarker, DraftPlanResponse, TripFormRequest } from "./types";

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
