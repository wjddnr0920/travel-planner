// 장소 문서 편집본을 바꾸는 함수. 받은 문서는 그대로 두고 바뀐 새 문서를 돌려준다.
// 장소 문서는 여행의 모든 일차를 일차순으로 담는다(서버가 저장할 때 확인한다)

import type { SelectedPlace, TripMealRestaurant, TripPlace, TripPlacesDocument } from "../types";

// 여행 최대 일수(7박 8일). 백엔드 backend/rules.py의 MAX_TRIP_DAYS와 같다
export const MAX_TRIP_DAYS = 8;

function updateDay(
  document: TripPlacesDocument,
  day: number,
  update: (places: TripPlace[]) => TripPlace[]
): TripPlacesDocument {
  return {
    ...document,
    days: document.days.map((dayPlaces) =>
      dayPlaces.day === day ? { ...dayPlaces, places: update(dayPlaces.places) } : dayPlaces
    )
  };
}

// 검색하거나 지도에서 고른 장소로 관광지를 만든다.
// 도시는 비워 두고(직접 추가한 관광지의 도시는 나중에 정한다), 활동은 비워 두면 저장할 때 "일반 관람"이 된다
export function toTripPlace(place: SelectedPlace, requestId: string | null): TripPlace {
  return {
    ...place,
    city: null,
    kind: "attraction",
    planned_activity: "",
    request_id: requestId,
    restaurant_id: null,
    category: null
  };
}

// 직접 일정에 넣을 식당. 활동은 받지 않아 저장할 때 "식사"가 된다
export function toRestaurantPlace(restaurant: TripMealRestaurant): TripPlace {
  return {
    place_id: restaurant.google_place_id,
    place_name: restaurant.name,
    latitude: restaurant.latitude,
    longitude: restaurant.longitude,
    address: restaurant.address,
    city: null,
    kind: "restaurant",
    planned_activity: "",
    request_id: null,
    restaurant_id: restaurant.restaurant_id,
    category: restaurant.category
  };
}

// 장소(관광지·식당)가 들어 있는 일차. 없으면 null
export function findPlaceDay(document: TripPlacesDocument, placeId: string): number | null {
  return document.days.find((dayPlaces) => dayPlaces.places.some((place) => place.place_id === placeId))?.day ?? null;
}

// 관광지를 그날 맨 뒤에 넣는다. AI 계획은 방문 순서를 B가 다시 정하고, 직접 일정은 사용자가 정한 순서 그대로다
export function addPlace(document: TripPlacesDocument, day: number, place: TripPlace): TripPlacesDocument {
  return updateDay(document, day, (places) => [...places, place]);
}

// 장소를 그날 다른 장소 바로 뒤에 넣는다(직접 일정에서 관광지 주변 식당 넣기)
export function insertPlaceAfter(
  document: TripPlacesDocument,
  day: number,
  afterPlaceId: string,
  place: TripPlace
): TripPlacesDocument {
  return updateDay(document, day, (places) => {
    const index = places.findIndex((item) => item.place_id === afterPlaceId);
    return [...places.slice(0, index + 1), place, ...places.slice(index + 1)];
  });
}

// 그날 안에서 장소를 한 칸 앞(-1)이나 뒤(+1)로 옮긴다(직접 일정)
export function moveWithinDay(document: TripPlacesDocument, day: number, index: number, delta: -1 | 1): TripPlacesDocument {
  return updateDay(document, day, (places) => {
    const next = [...places];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    return next;
  });
}

export function removePlace(document: TripPlacesDocument, day: number, placeId: string): TripPlacesDocument {
  return updateDay(document, day, (places) => places.filter((place) => place.place_id !== placeId));
}

// 관광지를 다른 날 맨 뒤로 옮긴다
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
  return updateDay(document, day, (places) =>
    places.map((place) => (place.place_id === placeId ? { ...place, planned_activity: activity } : place))
  );
}

// 두 날의 관광지를 맞바꾼다. 날짜는 그대로다
export function swapDays(document: TripPlacesDocument, dayA: number, dayB: number): TripPlacesDocument {
  const placesA = document.days[dayA - 1].places;
  const placesB = document.days[dayB - 1].places;
  return updateDay(updateDay(document, dayA, () => placesB), dayB, () => placesA);
}

// 일차를 1부터 다시 매긴다
function renumberDays(days: TripPlacesDocument["days"]): TripPlacesDocument["days"] {
  return days.map((dayPlaces, index) => ({ ...dayPlaces, day: index + 1 }));
}

// 일차 수를 dayCount로 맞춘다. 늘리면 맨 뒤에 빈 날을 더하고, 줄이면 뒷날을 그날 관광지와 함께 지운다
export function resizeDays(document: TripPlacesDocument, dayCount: number): TripPlacesDocument {
  return {
    ...document,
    days: Array.from({ length: dayCount }, (_, index) => document.days[index] ?? { day: index + 1, places: [] })
  };
}

// 그날과 그날 관광지를 지우고 뒷날들을 하루씩 당긴다
export function removeDay(document: TripPlacesDocument, day: number): TripPlacesDocument {
  return { ...document, days: renumberDays(document.days.filter((dayPlaces) => dayPlaces.day !== day)) };
}
