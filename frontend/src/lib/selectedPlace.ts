// 검색 칸이나 지도에서 고른 장소의 정보를 받아 여행 문서의 장소(장소 ID·이름·좌표·주소)로 바꾼다

import type { SelectedPlace } from "../types";

export const PLACE_LOAD_ERROR = "장소 정보를 불러오지 못했어요. 다시 선택해 주세요.";

// types는 Google 장소 종류 목록, primaryType은 그중 대표 종류다(관광지 추가에서 먹고 마시는 곳을 나눈다). 받지 못했으면 없다
export type AutocompletePlace = {
  placeName: string;
  placeId: string;
  lat?: number;
  lng?: number;
  address?: string;
  types?: string[];
  primaryType?: string;
};

// 고른 장소의 ID로 이름·주소·좌표·종류를 받는다. 검색 칸과 지도에서 고르기가 함께 쓴다.
// 자동완성 세션과 상관없는 새 장소로 요청하므로, 세션을 끝내는 요청(Enterprise + Atmosphere)이 아니라
// 받는 항목 중 가장 높은 등급인 이름(Pro)으로 매겨진다. 종류(types)는 Essentials, 대표 종류(primaryType)는 이름과 같은 Pro라
// 같이 받아도 등급은 그대로다.
// 요청이 실패하거나 이름을 받지 못하면 null
export async function fetchPlaceById(placeId: string): Promise<AutocompletePlace | null> {
  try {
    const { Place } = (await google.maps.importLibrary("places")) as google.maps.PlacesLibrary;
    const { place } = await new Place({ id: placeId, requestedLanguage: "ko" }).fetchFields({
      fields: ["displayName", "formattedAddress", "location", "types", "primaryType"]
    });
    const placeName = (place.displayName ?? "").trim();
    if (!placeName) {
      return null;
    }
    return {
      placeName,
      placeId,
      lat: place.location?.lat(),
      lng: place.location?.lng(),
      address: (place.formattedAddress ?? "").trim() || undefined,
      types: place.types ?? [],
      primaryType: place.primaryType ?? undefined
    };
  } catch {
    return null;
  }
}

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
