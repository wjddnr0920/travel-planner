// 자동완성이나 지도에서 고른 장소를 여행 문서의 장소(장소 ID·이름·좌표·주소)로 바꾼다

import type { SelectedPlace } from "../types";

export const PLACE_LOAD_ERROR = "장소 정보를 불러오지 못했어요. 다시 선택해 주세요.";

// types는 Google 장소 종류(관광지 추가에서 먹고 마시는 곳을 나눈다). 받지 못했으면 없다
export type AutocompletePlace = {
  placeName: string;
  placeId: string;
  lat?: number;
  lng?: number;
  address?: string;
  types?: string[];
};

// 장소 ID·좌표·주소를 받지 못했으면 null
export function toSelectedPlace(place: AutocompletePlace): SelectedPlace | null {
  if (!place.placeId || place.lat === undefined || place.lng === undefined || !place.address) {
    return null;
  }
  return {
    place_name: place.placeName,
    place_id: place.placeId,
    latitude: place.lat,
    longitude: place.lng,
    address: place.address
  };
}
