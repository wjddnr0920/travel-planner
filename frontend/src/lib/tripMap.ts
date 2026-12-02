// 여행 단계 페이지의 지도 마커

import { toMapSearchDestination } from "./plannerHelpers";
import type { PlanRoutePoint } from "../types";

interface MapPlace {
  place_id: string;
  place_name: string;
  latitude: number;
  longitude: number;
}

// 지도 마커 하나. 관광지 마커에는 지도에서 순서 번호가 붙는다
export function toMapPoint(place: MapPlace, pointType: NonNullable<PlanRoutePoint["pointType"]>): PlanRoutePoint {
  return {
    placeId: place.place_id,
    placeName: place.place_name,
    lat: place.latitude,
    lng: place.longitude,
    pointType
  };
}

// 찍을 마커가 없을 때 지도를 맞출 여행 지역
export function mapFallbackQuery(prefecture: string): string {
  return `일본 ${toMapSearchDestination(prefecture)}`;
}
