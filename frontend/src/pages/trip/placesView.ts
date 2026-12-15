// 장소 페이지와 직접 일정 동선 페이지가 함께 쓰는 장소 문서 보기: 그날 출발지·도착지, 지도 마커, 편집본(장소 문서와 날짜)

import { type AnchorKind, dayAnchorKinds } from "../../components/trip/TripStops";
import { isFoodPlace } from "../../lib/placesDraft";
import { toMapPoint } from "../../lib/tripMap";
import type { PlanRoutePoint, SelectedPlace, TripDates, TripPlace, TripPlacesDocument, TripWithRun } from "../../types";

// 출발지·도착지 종류에 맞는 숙소·공항. 직접 일정에서 아직 고르지 않았으면 null
export function anchorPlace(places: TripPlacesDocument, kind: AnchorKind): SelectedPlace | null {
  if (kind === "hotel") {
    return places.hotel;
  }
  return kind === "arrival" ? places.arrival_airport : places.departure_airport;
}

// 지도 그림을 고를 음식 종류. 지도·검색으로 고른 카페·바는 음식 종류를 몰라 카페·바 그림으로 찍는다(식당은 주황 핀)
function mapCategory(place: TripPlace): string | null {
  if (place.category) {
    return place.category;
  }
  if (place.kind === "cafe") {
    return "카페";
  }
  return place.kind === "bar" ? "바" : null;
}

// 고른 날의 지도 마커: 출발지 → 관광지·식당·카페·바(장소 문서 순서) → 도착지. 아직 고르지 않은 숙소·공항은 빼고 그린다
export function placeMapPoints(places: TripPlacesDocument, day: number, lastDay: number): PlanRoutePoint[] {
  const anchors = dayAnchorKinds(day, lastDay);
  const anchorPoints = (kind: AnchorKind) => {
    const place = anchorPlace(places, kind);
    return place ? [toMapPoint(place, kind === "hotel" ? "hotel" : "airport")] : [];
  };

  return [
    ...anchorPoints(anchors.start),
    ...places.days[day - 1].places.map((place) =>
      toMapPoint(place, isFoodPlace(place) ? "restaurant" : "attraction", mapCategory(place))
    ),
    ...anchorPoints(anchors.end)
  ];
}

// 편집본: 장소 문서와 직접 일정의 여행 날짜. 날짜만 다른 탭에서 바뀌어도 알 수 있게 함께 비교한다
export interface PlaceEdits {
  places: TripPlacesDocument;
  // 날짜를 정하지 않았으면 null이고, AI 계획의 날짜는 일차 정보(trip_days)에 있어 늘 null이다
  dates: TripDates | null;
}

// 저장된 장소 문서와 여행 날짜
export function savedPlaceEdits(places: TripPlacesDocument, { trip }: TripWithRun): PlaceEdits {
  if (trip.mode === "ai" || trip.input.entry_date === null) {
    return { places, dates: null };
  }
  return { places, dates: { entry_date: trip.input.entry_date, departure_date: trip.input.departure_date } };
}

function isSameDates(left: TripDates | null, right: TripDates | null): boolean {
  return left?.entry_date === right?.entry_date && left?.departure_date === right?.departure_date;
}

// 편집본이 저장된 것과 같은지. 장소 문서는 둘 다 서버 JSON에서 칸 순서를 유지한 채 바꾼 값이라 문자열로 비교한다
export function isSamePlaceEdits(left: PlaceEdits, right: PlaceEdits): boolean {
  return isSameDates(left.dates, right.dates) && JSON.stringify(left.places) === JSON.stringify(right.places);
}

// 장소와 함께 저장할 여행 날짜. 저장된 날짜와 같으면 보내지 않는다(null)
export function changedDates(edits: PlaceEdits, saved: PlaceEdits): TripDates | null {
  return isSameDates(edits.dates, saved.dates) ? null : edits.dates;
}
