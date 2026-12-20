// 일정 화면의 편집본과 지도 마커

import { type AnchorKind, dayAnchorKinds } from "../../components/trip/TripStops";
import { isFoodVisit, isMeal } from "../../lib/itinerary";
import { toMapPoint } from "../../lib/tripMap";
import { periodOf, type TripPeriodEdits } from "../../lib/tripPeriod";
import type { ItineraryStop, PlanRoutePoint, SelectedPlace, TripInput, TripItinerary } from "../../types";

// 출발지·도착지 종류에 맞는 숙소·공항. 직접 일정에서 아직 고르지 않았으면 null
export function anchorPlace(itinerary: TripItinerary, kind: AnchorKind): SelectedPlace | null {
  if (kind === "hotel") {
    return itinerary.hotel;
  }
  return kind === "arrival" ? itinerary.arrival_airport : itinerary.departure_airport;
}

// 지도 마커. 관광지는 번호 핀, 식당·카페·바는 음식 그림이다.
// 검색·지도로 고른 카페·바는 음식 종류를 몰라 카페·바 그림으로 찍는다(식당은 주황 핀)
function stopPoints(stop: ItineraryStop): PlanRoutePoint[] {
  if (isMeal(stop)) {
    const { restaurant } = stop;
    return restaurant
      ? [
          toMapPoint(
            { ...restaurant, place_id: restaurant.google_place_id, place_name: restaurant.name },
            "restaurant",
            restaurant.category
          )
        ]
      : [];
  }
  return isFoodVisit(stop)
    ? [toMapPoint(stop, "restaurant", stop.category ?? (stop.kind === "cafe" ? "카페" : "바"))]
    : [toMapPoint(stop, "attraction")];
}

// 고른 날의 지도 마커: 출발지 → 그날 순서 → 도착지. 아직 고르지 않은 숙소·공항은 빼고 그린다
export function planMapPoints(itinerary: TripItinerary, day: number): PlanRoutePoint[] {
  const anchors = dayAnchorKinds(day, itinerary.days.length);
  const anchorPoints = (kind: AnchorKind) => {
    const place = anchorPlace(itinerary, kind);
    return place ? [toMapPoint(place, kind === "hotel" ? "hotel" : "airport")] : [];
  };
  return [...anchorPoints(anchors.start), ...itinerary.days[day - 1].stops.flatMap(stopPoints), ...anchorPoints(anchors.end)];
}

// 전체 일정 보기의 마커 순서. 뒤에 찍은 마커가 위에 오므로 식당 그림, 관광지 핀, 숙소·공항(같은 곳은 한 번) 차례로 둔다
export function allDaysPointOrder(dayPoints: PlanRoutePoint[], anchors: PlanRoutePoint[]): PlanRoutePoint[] {
  return [
    ...dayPoints.filter((point) => point.pointType === "restaurant"),
    ...dayPoints.filter((point) => point.pointType !== "restaurant"),
    ...new Map(anchors.map((point) => [point.placeId, point])).values()
  ];
}

// 전체 일정 보기의 지도 마커: 모든 날의 장소에 일차를 붙이고, 숙소·공항은 한 번씩 찍는다. 아직 고르지 않은 숙소·공항은 뺀다
export function allDaysMapPoints(itinerary: TripItinerary): PlanRoutePoint[] {
  const dayPoints = itinerary.days.flatMap((day, index) =>
    day.stops.flatMap(stopPoints).map((point) => ({ ...point, day: index + 1 }))
  );
  const anchors: Array<[SelectedPlace | null, "hotel" | "airport"]> = [
    [itinerary.hotel, "hotel"],
    [itinerary.arrival_airport, "airport"],
    [itinerary.departure_airport, "airport"]
  ];
  return allDaysPointOrder(
    dayPoints,
    anchors.flatMap(([place, type]) => (place ? [toMapPoint(place, type)] : []))
  );
}

// 전체 일정 보기의 범례에 넣을 날: 장소가 있는 날(이동만 하는 날은 빠진다)
export function allDaysLegend(points: PlanRoutePoint[]): number[] {
  return [...new Set(points.flatMap((point) => (point.day ? [point.day] : [])))].sort((a, b) => a - b);
}

// 편집본: 일정 문서와 여행 기간(날짜·시각·페이스)
export interface PlanEdits {
  itinerary: TripItinerary;
  period: TripPeriodEdits;
}

export function savedEdits(itinerary: TripItinerary, input: TripInput): PlanEdits {
  return { itinerary, period: periodOf(input) };
}

// 편집본이 저장된 것과 같은지. 칸의 ID는 화면에서만 쓰는 값이라 함께 비교해도 되돌리면 같아진다.
// 둘 다 서버 JSON에서 칸 순서를 유지한 채 바꾼 값이라 문자열로 비교한다
export function isSameEdits(left: PlanEdits, right: PlanEdits): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
