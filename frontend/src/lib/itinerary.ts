// 일정 문서 편집본을 바꾸는 함수. 받은 문서는 그대로 두고 바뀐 새 문서를 돌려준다.
// 하루는 들를 곳(관광지·카페·바)과 점심·저녁을 순서대로 담고, 이 순서로 시간표를 만든다.
// 점심과 저녁은 하루에 하나씩만 두고, 점심은 늘 저녁보다 앞에 둔다.
// 그날 순서·장소·머무는 시간을 고치면 AI가 정해 둔 식사 시각(12:30쯤)은 맞지 않게 되어 지운다(시간표에서 다시 정한다)

import { haversineDistanceMeters } from "./plannerHelpers";
import type {
  ItineraryDay,
  ItineraryStop,
  MealStop,
  MealType,
  SelectedPlace,
  StopStay,
  TripItinerary,
  TripMealRestaurant,
  VisitStop
} from "../types";

// 여행 최대 일수(7박 8일). 백엔드 backend/rules.py의 MAX_TRIP_DAYS와 같다.
// AI로 만들 수 있는 일수는 서버 설정이 더 짧게 정한다(AiCredits의 max_trip_days)
export const MAX_TRIP_DAYS = 8;
// 활동(여기서 할 일)에 적을 수 있는 글자 수. 백엔드 backend/rules.py의 MAX_ACTIVITY_LENGTH와 같다.
// AI가 쓴 활동은 더 길 수 있고, 그대로 두면 저장된다
export const MAX_ACTIVITY_LENGTH = 150;
// 새로 넣은 곳의 머무는 시간(분)
const DEFAULT_STAY_MINUTES = 60;
// 식사 장소와 식당이 이보다 멀면 카드에 거리를 알려 준다(m). 시간표도 이보다 먼 식당까지는 이동을 실제로 조회한다(서버 규칙과 같다)
export const MEAL_NEARBY_MAX_M = 1000;

// 머무는 시간 목록(분): 1시간까지 10분, 4시간까지 30분, 그 뒤로 1시간 간격
export const STAY_CHOICES = [10, 20, 30, 40, 50, 60, 90, 120, 150, 180, 210, 240, 300, 360, 420, 480, 540, 600];

export function isMeal(stop: ItineraryStop): stop is MealStop {
  return stop.kind === "meal";
}

// 카페·바인지
export function isFoodVisit(stop: ItineraryStop): stop is VisitStop & { kind: "cafe" | "bar" } {
  return stop.kind === "cafe" || stop.kind === "bar";
}

// 구글 장소 ID. 식당을 정하지 않은 식사는 null
export function stopPlaceId(stop: ItineraryStop): string | null {
  return isMeal(stop) ? (stop.restaurant?.google_place_id ?? null) : stop.place_id;
}

export function stopName(stop: ItineraryStop): string {
  return isMeal(stop) ? (stop.restaurant?.name ?? "추천 식당 없음") : stop.place_name;
}

function defaultStay(): StopStay {
  return { minutes: DEFAULT_STAY_MINUTES, source: "default" };
}

// 검색하거나 지도에서 고른 곳. 활동은 비워 두면 AI가 동선을 만들 때 채운다
export function newVisit(place: SelectedPlace, kind: VisitStop["kind"], requestId: string | null): VisitStop {
  return {
    id: crypto.randomUUID(),
    kind,
    place_id: place.place_id,
    place_name: place.place_name,
    latitude: place.latitude,
    longitude: place.longitude,
    address: place.address,
    city: null,
    planned_activity: "",
    request_id: requestId,
    restaurant_id: null,
    category: null,
    added_by: "user",
    stay: defaultStay()
  };
}

// 주변 카페·찜한 식당에서 고른 카페와 바
export function newFoodVisit(restaurant: TripMealRestaurant, kind: "cafe" | "bar"): VisitStop {
  const { google_place_id, name, latitude, longitude, address } = restaurant;
  return {
    ...newVisit({ place_id: google_place_id, place_name: name, latitude, longitude, address }, kind, null),
    restaurant_id: restaurant.restaurant_id,
    category: restaurant.category
  };
}

// 직접 고른 점심·저녁
export function newMeal(mealType: MealType, restaurant: TripMealRestaurant): MealStop {
  return {
    id: crypto.randomUUID(),
    kind: "meal",
    meal_type: mealType,
    restaurant,
    planned_start: null,
    chosen: true,
    stay: defaultStay()
  };
}

// 검색·지도에서 고른 식당(DB에 없어 음식 종류와 영업시간은 모른다)
export function toMealRestaurant(place: SelectedPlace): TripMealRestaurant {
  return {
    restaurant_id: null,
    google_place_id: place.place_id,
    name: place.place_name,
    latitude: place.latitude,
    longitude: place.longitude,
    address: place.address,
    category: null
  };
}

export function findMeal(stops: ItineraryStop[], mealType: MealType): MealStop | undefined {
  return stops.filter(isMeal).find((stop) => stop.meal_type === mealType);
}

// 이 장소가 들어 있는 일차. 없으면 null. 같은 장소는 여행에 한 번만 넣는다
export function findPlaceDay(itinerary: TripItinerary, placeId: string): number | null {
  return itinerary.days.find((day) => day.stops.some((stop) => stopPlaceId(stop) === placeId))?.day ?? null;
}

// 관광지에만 붙이는 순서 번호(지도 핀과 같다). 식사와 카페·바는 음식 그림을 쓴다
export function attractionNumbers(stops: ItineraryStop[]): Map<string, number> {
  const attractions = stops.filter((stop) => stop.kind === "attraction");
  return new Map(attractions.map((stop, index) => [stop.id, index + 1]));
}

function updateDay(itinerary: TripItinerary, day: number, update: (day: ItineraryDay) => ItineraryDay): TripItinerary {
  return { ...itinerary, days: itinerary.days.map((item) => (item.day === day ? update(item) : item)) };
}

// 그날 순서나 머무는 시간이 바뀌어, AI가 정해 둔 식사 시각을 지운다
function withoutPlannedStarts(stops: ItineraryStop[]): ItineraryStop[] {
  return stops.map((stop) => (isMeal(stop) && stop.planned_start !== null ? { ...stop, planned_start: null } : stop));
}

// 여행 날짜나 입출국 시각이 바뀌면 모든 날의 식사 시각을 지운다
export function clearPlannedStarts(itinerary: TripItinerary): TripItinerary {
  return { ...itinerary, days: itinerary.days.map((day) => ({ ...day, stops: withoutPlannedStarts(day.stops) })) };
}

function updateStops(
  itinerary: TripItinerary,
  day: number,
  update: (stops: ItineraryStop[]) => ItineraryStop[]
): TripItinerary {
  return updateDay(itinerary, day, (item) => ({ ...item, stops: withoutPlannedStarts(update(item.stops)) }));
}

// 넣고 싶은 자리에 가장 가까우면서 점심이 저녁보다 앞인 자리
function allowedIndex(stops: ItineraryStop[], stop: ItineraryStop, index: number): number {
  if (!isMeal(stop)) {
    return index;
  }
  const other = findMeal(stops, stop.meal_type === "lunch" ? "dinner" : "lunch");
  if (!other) {
    return index;
  }
  const otherIndex = stops.indexOf(other);
  return stop.meal_type === "lunch" ? Math.min(index, otherIndex) : Math.max(index, otherIndex + 1);
}

// 동선에서 뺀 곳을 직접 다시 넣었으면 뺀 곳 목록에서 지운다. 같은 장소는 여행에 한 번만 둔다
function withoutExcluded(itinerary: TripItinerary, placeId: string | null): TripItinerary {
  return {
    ...itinerary,
    days: itinerary.days.map((day) =>
      day.excluded.some((item) => item.place.place_id === placeId)
        ? { ...day, excluded: day.excluded.filter((item) => item.place.place_id !== placeId) }
        : day
    )
  };
}

// 그날에 넣는다. afterId가 있으면 그 칸 바로 뒤, 없으면 맨 뒤(숙소·공항 바로 앞)다
export function addStop(itinerary: TripItinerary, day: number, stop: ItineraryStop, afterId: string | null = null): TripItinerary {
  return updateStops(withoutExcluded(itinerary, stopPlaceId(stop)), day, (stops) => {
    const wanted = afterId === null ? stops.length : stops.findIndex((item) => item.id === afterId) + 1;
    const index = allowedIndex(stops, stop, wanted);
    return [...stops.slice(0, index), stop, ...stops.slice(index)];
  });
}

export function removeStop(itinerary: TripItinerary, day: number, stopId: string): TripItinerary {
  return updateStops(itinerary, day, (stops) => stops.filter((stop) => stop.id !== stopId));
}

// 숙소나 공항으로 정한 곳이 들를 곳에도 있으면 뺀다
export function removeVisit(itinerary: TripItinerary, placeId: string): TripItinerary {
  for (const { day, stops } of itinerary.days) {
    const visit = stops.find((stop) => !isMeal(stop) && stop.place_id === placeId);
    if (visit) {
      return removeStop(itinerary, day, visit.id);
    }
  }
  return itinerary;
}

// 그 끼니의 식당만 바꾼다. 자리와 머무는 시간은 그대로 둔다. 지금 식당을 다시 고르면 바꾸지 않는다
export function replaceMealRestaurant(
  itinerary: TripItinerary,
  day: number,
  mealType: MealType,
  restaurant: TripMealRestaurant
): TripItinerary {
  return updateDay(withoutExcluded(itinerary, restaurant.google_place_id), day, (item) => ({
    ...item,
    stops: item.stops.map((stop) =>
      isMeal(stop) && stop.meal_type === mealType && stop.restaurant?.google_place_id !== restaurant.google_place_id
        ? { ...stop, restaurant, chosen: true }
        : stop
    )
  }));
}

// 다른 날로 옮길 때 그 식사가 들어갈 끼니. 같은 끼니가 비어 있으면 그 끼니, 아니면 다른 빈 끼니이고, 다 찼으면 null이다
export function openMealType(stops: ItineraryStop[], meals: MealType[], wanted: MealType): MealType | null {
  const open = meals.filter((meal) => !findMeal(stops, meal));
  return open.includes(wanted) ? wanted : (open[0] ?? null);
}

// 다른 날 맨 뒤로 옮긴다. 식사는 그날 빈 끼니(openMealType으로 확인한 것)로 들어간다
export function moveStopToDay(
  itinerary: TripItinerary,
  fromDay: number,
  stop: ItineraryStop,
  toDay: number,
  mealType: MealType | null
): TripItinerary {
  const moved = isMeal(stop) ? { ...stop, meal_type: mealType! } : stop;
  return addStop(removeStop(itinerary, fromDay, stop.id), toDay, moved);
}

// 끌어서 바꾼 순서를 넣는다. order는 일차순으로 그날 칸의 ID를 놓은 것이고, 옮긴 식사의 끼니가 바뀌었으면 함께 바꾼다
export function applyOrder(
  itinerary: TripItinerary,
  order: string[][],
  movedMeal: { id: string; mealType: MealType } | null
): TripItinerary {
  const byId = new Map(itinerary.days.flatMap((day) => day.stops.map((stop) => [stop.id, stop] as const)));
  return {
    ...itinerary,
    days: itinerary.days.map((day, index) => {
      const ids = order[index];
      if (ids.length === day.stops.length && ids.every((id, position) => day.stops[position].id === id)) {
        return day;
      }
      const stops = ids.map((id) => {
        const stop = byId.get(id)!;
        return isMeal(stop) && movedMeal?.id === id ? { ...stop, meal_type: movedMeal.mealType } : stop;
      });
      return { ...day, stops: withoutPlannedStarts(stops) };
    })
  };
}

export function setActivity(itinerary: TripItinerary, day: number, stopId: string, activity: string): TripItinerary {
  return updateDay(itinerary, day, (item) => ({
    ...item,
    stops: item.stops.map((stop) => (stop.id === stopId && !isMeal(stop) ? { ...stop, planned_activity: activity } : stop))
  }));
}

// 머무는 시간을 직접 고친다
export function setStay(itinerary: TripItinerary, day: number, stopId: string, minutes: number): TripItinerary {
  return updateStops(itinerary, day, (stops) =>
    stops.map((stop) => (stop.id === stopId ? { ...stop, stay: { minutes, source: "user" } } : stop))
  );
}

// AI가 뺀 곳을 그날 맨 뒤에 다시 넣는다
export function restoreExcluded(itinerary: TripItinerary, day: number, stopId: string): TripItinerary {
  const { place } = itinerary.days[day - 1].excluded.find((item) => item.place.id === stopId)!;
  return addStop(itinerary, day, place);
}

// 장소가 없는 새 일차
export function emptyDay(day: number): ItineraryDay {
  return { day, stops: [], excluded: [], missed_meals: [], ai_routed: false, route_failure: null };
}

// 두 날의 일정을 맞바꾼다. 날짜는 그대로다
export function swapDays(itinerary: TripItinerary, dayA: number, dayB: number): TripItinerary {
  const a = itinerary.days[dayA - 1];
  const b = itinerary.days[dayB - 1];
  const placed = (source: ItineraryDay, day: number): ItineraryDay => ({
    ...source,
    day,
    stops: withoutPlannedStarts(source.stops)
  });
  return updateDay(updateDay(itinerary, dayA, () => placed(b, dayA)), dayB, () => placed(a, dayB));
}

// 일차 수를 dayCount로 맞춘다. 늘리면 맨 뒤에 빈 날을 더하고, 줄이면 뒷날을 그날 장소와 함께 지운다
export function resizeDays(itinerary: TripItinerary, dayCount: number): TripItinerary {
  return {
    ...itinerary,
    days: Array.from({ length: dayCount }, (_, index) => itinerary.days[index] ?? emptyDay(index + 1))
  };
}

// 그날과 그날 장소를 지우고 뒷날들을 하루씩 당긴다
export function removeDay(itinerary: TripItinerary, day: number): TripItinerary {
  return {
    ...itinerary,
    days: itinerary.days.filter((item) => item.day !== day).map((item, index) => ({ ...item, day: index + 1 }))
  };
}

interface NearbyPlace {
  name: string;
  isHotel: boolean;
  latitude: number;
  longitude: number;
  distanceM: number | null;
}

// 식사 자리 바로 앞뒤 장소(다른 식사는 건너뛴다, 없으면 그날 출발지·도착지) 중 식당에서 가까운 곳.
// 식당이 없으면 앞 장소다. 숙소·공항을 정하지 않은 빈 날이면 null
export function nearMeal(
  stops: ItineraryStop[],
  meal: MealStop,
  start: SelectedPlace | null,
  end: SelectedPlace | null,
  hotel: SelectedPlace | null
): NearbyPlace | null {
  const index = stops.indexOf(meal);
  const before = stops.slice(0, index).reverse().find((stop): stop is VisitStop => !isMeal(stop)) ?? start;
  const after = stops.slice(index + 1).find((stop): stop is VisitStop => !isMeal(stop)) ?? end;
  const { restaurant } = meal;
  const places = [before, after]
    .filter((place) => place !== null)
    .map((place) => ({
      name: place.place_name,
      isHotel: place.place_id === hotel?.place_id,
      latitude: place.latitude,
      longitude: place.longitude,
      distanceM: restaurant
        ? haversineDistanceMeters(place.latitude, place.longitude, restaurant.latitude, restaurant.longitude)
        : null
    }));
  if (places.length === 0) {
    return null;
  }
  return places.reduce((nearest, place) => ((place.distanceM ?? 0) < (nearest.distanceM ?? 0) ? place : nearest));
}
