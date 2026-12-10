// 장소 페이지와 직접 일정 동선 페이지가 함께 쓰는 장소 문서 보기: 그날 출발지·도착지, 지도 마커, 직접 일정의 날짜, 편집본 비교

import { type AnchorKind, dayAnchorKinds } from "../../components/trip/TripStops";
import { isRestaurantPlace } from "../../lib/placesDraft";
import { toMapPoint } from "../../lib/tripMap";
import type { PlanRoutePoint, SelectedPlace, TripDates, TripPlacesDocument, TripWithRun } from "../../types";

// 출발지·도착지 종류에 맞는 숙소·공항. 직접 일정에서 아직 고르지 않았으면 null
export function anchorPlace(places: TripPlacesDocument, kind: AnchorKind): SelectedPlace | null {
  if (kind === "hotel") {
    return places.hotel;
  }
  return kind === "arrival" ? places.arrival_airport : places.departure_airport;
}

// 고른 날 모은 장소(관광지·식당)의 지도 마커. 장소 페이지는 장소를 모으는 곳이라 숙소·공항은 찍지 않는다
export function collectedMapPoints(places: TripPlacesDocument, day: number): PlanRoutePoint[] {
  return places.days[day - 1].places.map((place) =>
    toMapPoint(place, isRestaurantPlace(place) ? "restaurant" : "attraction", place.category)
  );
}

// 직접 일정 동선 페이지의 지도 마커: 출발지 → 장소(동선 순서) → 도착지. 아직 고르지 않은 숙소·공항은 빼고 그린다
export function manualRouteMapPoints(places: TripPlacesDocument, day: number, lastDay: number): PlanRoutePoint[] {
  const anchors = dayAnchorKinds(day, lastDay);
  const anchorPoints = (kind: AnchorKind) => {
    const place = anchorPlace(places, kind);
    return place ? [toMapPoint(place, kind === "hotel" ? "hotel" : "airport")] : [];
  };

  return [...anchorPoints(anchors.start), ...collectedMapPoints(places, day), ...anchorPoints(anchors.end)];
}

// 직접 일정에 저장된 여행 날짜. 정하지 않았으면 null이고, AI 계획의 날짜는 일차 정보(trip_days)에 있어 쓰지 않는다
export function savedTripDates(data: TripWithRun): TripDates | null {
  const { trip } = data;
  if (trip.mode === "ai" || trip.input.entry_date === null) {
    return null;
  }
  return { entry_date: trip.input.entry_date, departure_date: trip.input.departure_date };
}

// 편집본이 저장된 문서와 같은지. 둘 다 서버 JSON에서 칸 순서를 유지한 채 바꾼 값이라 문자열로 비교한다
export function isSameDocument(left: TripPlacesDocument, right: TripPlacesDocument): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
