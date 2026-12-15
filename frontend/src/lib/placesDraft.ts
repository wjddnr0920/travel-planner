// 장소 문서 편집본을 바꾸는 함수. 받은 문서는 그대로 두고 바뀐 새 문서를 돌려준다.
// 장소 문서는 여행의 모든 일차를 일차순으로 담는다(서버가 저장할 때 확인한다).
// 그날 장소의 순서는 동선 페이지의 순서다. 순서를 바꾸지 않은 날은 장소를 더하거나 뺄 때마다 규칙대로 다시 놓고
// (관광지는 넣은 순서, 식당·카페·바는 가장 가까운 관광지 바로 뒤), 앞으로·뒤로로 순서를 바꾼 날은 그 순서를 지키며 새 장소만 규칙대로 끼워 넣는다

import { haversineDistanceMeters } from "./plannerHelpers";
import type { FoodKind, SelectedPlace, TripDayPlaces, TripMealRestaurant, TripPlace, TripPlacesDocument } from "../types";

// 여행 최대 일수(7박 8일). 백엔드 backend/rules.py의 MAX_TRIP_DAYS와 같다.
// AI로 만들 수 있는 일수는 서버 설정이 더 짧게 정한다(AiCredits의 max_trip_days)
export const MAX_TRIP_DAYS = 8;
// 활동(여기서 할 일)에 적을 수 있는 글자 수. 백엔드 backend/rules.py의 MAX_ACTIVITY_LENGTH와 같다.
// AI가 쓴 활동은 더 길 수 있고, 그대로 두면 저장된다
export const MAX_ACTIVITY_LENGTH = 150;

// 먹고 마시는 곳(식당·카페·바)인지. 종류가 생기기 전에 저장한 문서는 장소에 kind가 없어, 식당이 아니면 관광지로 본다
export function isFoodPlace(place: TripPlace): place is TripPlace & { kind: FoodKind } {
  return place.kind === "restaurant" || place.kind === "cafe" || place.kind === "bar";
}

// 그날 관광지 중 먹고 마시는 곳에서 가장 가까운 곳과 그 직선거리(m). 그날 관광지가 없으면 null
export function nearestAttraction(
  places: TripPlace[],
  food: TripPlace
): { place: TripPlace; distanceM: number } | null {
  let nearest: { place: TripPlace; distanceM: number } | null = null;
  for (const place of places) {
    if (isFoodPlace(place)) {
      continue;
    }
    const distanceM = haversineDistanceMeters(place.latitude, place.longitude, food.latitude, food.longitude);
    if (nearest === null || distanceM < nearest.distanceM) {
      nearest = { place, distanceM };
    }
  }
  return nearest;
}

// 규칙대로 놓은 순서: 관광지는 지금 순서 그대로 두고, 식당·카페·바는 가장 가까운 관광지 바로 뒤에 지금 순서대로 붙인다.
// 관광지가 없는 날은 식당·카페·바만 지금 순서대로 둔다
function arrangeByRule(places: TripPlace[]): TripPlace[] {
  const attractions = places.filter((place) => !isFoodPlace(place));
  if (attractions.length === 0) {
    return places;
  }
  const followers = new Map(attractions.map((place) => [place.place_id, [] as TripPlace[]]));
  for (const place of places) {
    if (isFoodPlace(place)) {
      followers.get(nearestAttraction(attractions, place)!.place.place_id)!.push(place);
    }
  }
  return attractions.flatMap((place) => [place, ...followers.get(place.place_id)!]);
}

// 순서를 바꾼 날에 장소를 끼워 넣는다. 관광지는 맨 뒤에 넣고, 식당·카페·바는 가장 가까운 관광지와 그 뒤에 이어진
// 식당·카페·바들 다음에 넣는다. 관광지가 없는 날의 식당·카페·바는 맨 뒤에 넣는다
function insertByRule(places: TripPlace[], place: TripPlace): TripPlace[] {
  const nearest = isFoodPlace(place) ? nearestAttraction(places, place) : null;
  if (nearest === null) {
    return [...places, place];
  }
  let index = places.indexOf(nearest.place) + 1;
  while (index < places.length && isFoodPlace(places[index])) {
    index += 1;
  }
  return [...places.slice(0, index), place, ...places.slice(index)];
}

function updateDay(
  document: TripPlacesDocument,
  day: number,
  update: (dayPlaces: TripDayPlaces) => TripDayPlaces
): TripPlacesDocument {
  return {
    ...document,
    days: document.days.map((dayPlaces) => (dayPlaces.day === day ? update(dayPlaces) : dayPlaces))
  };
}

// 검색하거나 지도에서 고른 장소를 만든다. 관광지가 아니면 먹고 마시는 곳(DB에 없어 음식 종류는 모른다)이다.
// 도시는 비워 두고(직접 추가한 관광지의 도시는 나중에 정한다), 활동은 비워 두면 관광지는 빈 칸 그대로 저장해 동선을 만들 때 AI가 채우고,
// 먹고 마시는 곳은 저장할 때 종류별 활동이 된다
export function toTripPlace(place: SelectedPlace, requestId: string | null, kind: TripPlace["kind"] = "attraction"): TripPlace {
  return {
    ...place,
    city: null,
    kind,
    planned_activity: "",
    request_id: requestId,
    restaurant_id: null,
    category: null
  };
}

// 장소에 넣을 식당·카페·바(주변 식당·카페 창에서 고른 곳). 활동은 받지 않아 저장할 때 종류별 활동이 된다
export function toFoodPlace(restaurant: TripMealRestaurant, kind: FoodKind): TripPlace {
  return {
    place_id: restaurant.google_place_id,
    place_name: restaurant.name,
    latitude: restaurant.latitude,
    longitude: restaurant.longitude,
    address: restaurant.address,
    city: null,
    kind,
    planned_activity: "",
    request_id: null,
    restaurant_id: restaurant.restaurant_id,
    category: restaurant.category
  };
}

// 장소(관광지·식당·카페·바)가 들어 있는 일차. 없으면 null
export function findPlaceDay(document: TripPlacesDocument, placeId: string): number | null {
  return document.days.find((dayPlaces) => dayPlaces.places.some((place) => place.place_id === placeId))?.day ?? null;
}

// 장소를 그날에 규칙대로 넣는다(관광지는 맨 뒤, 식당·카페·바는 가장 가까운 관광지 바로 뒤). AI 계획은 방문 순서를 B가 다시 정한다
export function addPlace(document: TripPlacesDocument, day: number, place: TripPlace): TripPlacesDocument {
  return updateDay(document, day, (dayPlaces) => ({
    ...dayPlaces,
    places: dayPlaces.custom_order
      ? insertByRule(dayPlaces.places, place)
      : arrangeByRule([...dayPlaces.places, place])
  }));
}

// 그날 안에서 장소를 한 칸 앞(-1)이나 뒤(+1)로 옮기고, 순서를 바꾼 날로 표시한다(직접 일정 동선 페이지)
export function moveWithinDay(document: TripPlacesDocument, day: number, index: number, delta: -1 | 1): TripPlacesDocument {
  return updateDay(document, day, (dayPlaces) => {
    const places = [...dayPlaces.places];
    [places[index], places[index + delta]] = [places[index + delta], places[index]];
    return { ...dayPlaces, places, custom_order: true };
  });
}

// 장소를 뺀다. 순서를 바꾸지 않은 날은 남은 장소를 규칙대로 다시 놓는다(뺀 관광지 뒤의 식당·카페·바는 다른 가까운 관광지로 간다)
export function removePlace(document: TripPlacesDocument, day: number, placeId: string): TripPlacesDocument {
  return updateDay(document, day, (dayPlaces) => {
    const places = dayPlaces.places.filter((place) => place.place_id !== placeId);
    return { ...dayPlaces, places: dayPlaces.custom_order ? places : arrangeByRule(places) };
  });
}

// 장소를 다른 날로 옮긴다. 옮긴 날에는 규칙대로 넣는다
export function movePlace(
  document: TripPlacesDocument,
  fromDay: number,
  placeId: string,
  toDay: number
): TripPlacesDocument {
  const place = document.days[fromDay - 1].places.find((item) => item.place_id === placeId)!;
  return addPlace(removePlace(document, fromDay, placeId), toDay, place);
}

export function setActivity(
  document: TripPlacesDocument,
  day: number,
  placeId: string,
  activity: string
): TripPlacesDocument {
  return updateDay(document, day, (dayPlaces) => ({
    ...dayPlaces,
    places: dayPlaces.places.map((place) => (place.place_id === placeId ? { ...place, planned_activity: activity } : place))
  }));
}

// 두 날의 장소를 순서를 바꾼 표시와 함께 맞바꾼다. 날짜는 그대로다
export function swapDays(document: TripPlacesDocument, dayA: number, dayB: number): TripPlacesDocument {
  const placesA = document.days[dayA - 1];
  const placesB = document.days[dayB - 1];
  return updateDay(updateDay(document, dayA, () => ({ ...placesB, day: dayA })), dayB, () => ({ ...placesA, day: dayB }));
}

// 일차를 1부터 다시 매긴다
function renumberDays(days: TripPlacesDocument["days"]): TripPlacesDocument["days"] {
  return days.map((dayPlaces, index) => ({ ...dayPlaces, day: index + 1 }));
}

// 일차 수를 dayCount로 맞춘다. 늘리면 맨 뒤에 빈 날을 더하고, 줄이면 뒷날을 그날 장소와 함께 지운다
export function resizeDays(document: TripPlacesDocument, dayCount: number): TripPlacesDocument {
  return {
    ...document,
    days: Array.from(
      { length: dayCount },
      (_, index) => document.days[index] ?? { day: index + 1, places: [], custom_order: false }
    )
  };
}

// 그날과 그날 장소를 지우고 뒷날들을 하루씩 당긴다
export function removeDay(document: TripPlacesDocument, day: number): TripPlacesDocument {
  return { ...document, days: renumberDays(document.days.filter((dayPlaces) => dayPlaces.day !== day)) };
}
