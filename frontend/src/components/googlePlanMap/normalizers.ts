import type { PlanRoutePoint } from "../../types";
import type { AirportDirectoryMapPoint } from "./types";

export function normalizePlaces(values: PlanRoutePoint[]): PlanRoutePoint[] {
  const out: PlanRoutePoint[] = [];
  for (const value of values) {
    const placeId = value.placeId.trim();
    const placeName = value.placeName.trim();
    if (!placeId || !placeName || !Number.isFinite(value.lat) || !Number.isFinite(value.lng)) {
      continue;
    }
    out.push({
      placeId,
      placeName,
      lat: value.lat,
      lng: value.lng,
      pointType: value.pointType ?? "attraction",
      category: value.category,
      day: value.day
    });
  }
  return out;
}

export function normalizeAirportDirectoryPoints(values: AirportDirectoryMapPoint[]): AirportDirectoryMapPoint[] {
  const out: AirportDirectoryMapPoint[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (!value.id.trim() || !value.code.trim() || !value.name.trim()) {
      continue;
    }
    if (!Number.isFinite(value.lat) || !Number.isFinite(value.lng)) {
      continue;
    }
    const key = `${value.id.trim()}:${value.lat.toFixed(6)}:${value.lng.toFixed(6)}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push({
      id: value.id.trim(),
      code: value.code.trim(),
      name: value.name.trim(),
      placeId: value.placeId,
      lat: value.lat,
      lng: value.lng,
      recommended: value.recommended === true
    });
  }
  return out;
}

