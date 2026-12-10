// 여행 화면 카드의 장소 사진: 불러오기 상태와 카드마다 사진 찾기

import type { PlacePhoto, TripSelectedMeal } from "../types";

// 여행 사진 불러오기 상태. 처음 불러오는 동안만 loading이고, 다시 불러오는 동안은 앞의 사진을 그대로 둔다
export type TripPhotosLoad =
  | { status: "loading" }
  | { status: "loaded"; photos: Record<string, PlacePhoto | null> }
  | { status: "failed" };

// 카드 오른쪽 사진. 처음 불러오는 중이면 loading(회색 칸)이고, 사진이 없거나 불러오지 못했으면 null이다
export type StopPhoto = PlacePhoto | "loading" | null;

// 장소 ID로 카드 사진을 찾는 함수. 저장하기 전에 새로 넣은 장소는 사진 목록에 없어 null이다
export function stopPhotoLookup(load: TripPhotosLoad): (placeId: string) => StopPhoto {
  return (placeId) => {
    if (load.status === "loading") {
      return "loading";
    }
    return load.status === "loaded" ? (load.photos[placeId] ?? null) : null;
  };
}

// 식사 식당의 장소 ID. 식당을 정하지 않은 식사는 뺀다
export function mealPlaceIds(meals: TripSelectedMeal[]): string[] {
  return meals.flatMap((meal) => (meal.selected ? [meal.selected.restaurant.google_place_id] : []));
}

// 일차 카드 아래에 사진 출처를 붙일지: 그날 카드에 사진이 하나라도 있으면 붙인다
export function hasShownPhoto(photoFor: (placeId: string) => StopPhoto, placeIds: string[]): boolean {
  return placeIds.some((placeId) => {
    const photo = photoFor(placeId);
    return photo !== null && photo !== "loading";
  });
}
