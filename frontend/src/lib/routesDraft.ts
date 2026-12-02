import type {
  TripAssignedDailyPlan,
  TripDailyRouteInput,
  TripMealRestaurant,
  TripRestaurantChoice,
  TripRouteEditDay,
  TripRoutePlace,
  TripRoutesResult,
  TripSelectedMeal
} from "../types";
import { haversineDistanceMeters } from "./plannerHelpers";

// 동선 편집본을 바꾸는 함수. 받은 동선은 그대로 두고 바뀐 새 동선을 돌려준다.
// 식사는 기준 장소에 붙어 있다: 출발지에서 출발한 직후, 방문하는 관광지를 보기 전·본 뒤, 도착지에 들어가기 전.
// 방문 순서가 바뀌면 식사는 붙은 장소를 따라 움직이고, 서버는 저장할 때 같은 규칙으로 확인한다

// 사용자가 동선에서 뺀 관광지의 이유(서버와 같은 문구)
const USER_EXCLUDED_REASON = "직접 뺐어요";

// 기준 장소에서 이 거리보다 먼 식당은 거리를 알려 준다. 시간표도 이보다 먼 식당까지는 이동을 실제로 조회한다(서버 규칙과 같다)
export const MEAL_NEARBY_MAX_M = 1000;

export type MealPosition =
  | { kind: "start" }
  | { kind: "end" }
  | { kind: "visit"; placeId: string; timing: "before" | "after" };

// 그날의 출발지·관광지·도착지
function dayPlaces(dayInput: TripDailyRouteInput): Map<string, TripRoutePlace> {
  return new Map([dayInput.start, ...dayInput.stops, dayInput.end].map((place) => [place.place_id, place]));
}

// 식사의 지금 위치. 출발지와 도착지가 같은 장소(숙소)면 첫 관광지 전은 출발 직후, 그 밖은 도착 전으로 본다
export function mealPosition(plan: TripAssignedDailyPlan, meal: TripSelectedMeal): MealPosition {
  const index = plan.optimized_route.ordered_place_ids.indexOf(meal.anchor_place_id);
  if (index >= 0) {
    return { kind: "visit", placeId: meal.anchor_place_id, timing: meal.after_visit_count <= index ? "before" : "after" };
  }
  const { start, end } = plan.daily_input;
  if (meal.anchor_place_id === start.place_id && (start.place_id !== end.place_id || meal.after_visit_count === 0)) {
    return { kind: "start" };
  }
  return { kind: "end" };
}

function positionAnchor(dayInput: TripDailyRouteInput, position: MealPosition): string {
  switch (position.kind) {
    case "start":
      return dayInput.start.place_id;
    case "end":
      return dayInput.end.place_id;
    case "visit":
      return position.placeId;
  }
}

function positionCount(order: string[], position: MealPosition): number {
  switch (position.kind) {
    case "start":
      return 0;
    case "end":
      return order.length;
    case "visit": {
      const index = order.indexOf(position.placeId);
      return position.timing === "before" ? index : index + 1;
    }
  }
}

// 기준 장소에서 식당까지의 직선거리(m). 저장하면 서버도 같은 방식으로 다시 계산한다
function restaurantDistanceM(anchor: TripRoutePlace, restaurant: TripMealRestaurant): number {
  return haversineDistanceMeters(anchor.latitude, anchor.longitude, restaurant.latitude, restaurant.longitude);
}

// 방문 순서·뺀 관광지와 식사 위치(식사 종류별)로 하루 계획을 다시 만든다. 식사의 기준 장소가 바뀌면 거리도 다시 잰다
function rebuildPlan(
  plan: TripAssignedDailyPlan,
  order: string[],
  excludedPlaces: TripAssignedDailyPlan["optimized_route"]["excluded_places"],
  positions: Map<TripSelectedMeal["meal_type"], MealPosition>
): TripAssignedDailyPlan {
  const places = dayPlaces(plan.daily_input);

  return {
    ...plan,
    optimized_route: { ...plan.optimized_route, ordered_place_ids: order, excluded_places: excludedPlaces },
    selected_meals: plan.selected_meals.map((meal) => {
      const position = positions.get(meal.meal_type)!;
      const anchorPlaceId = positionAnchor(plan.daily_input, position);
      const moved = { ...meal, anchor_place_id: anchorPlaceId, after_visit_count: positionCount(order, position) };
      if (!meal.selected || anchorPlaceId === meal.anchor_place_id) {
        return moved;
      }
      return {
        ...moved,
        selected: { ...meal.selected, distance_m: restaurantDistanceM(places.get(anchorPlaceId)!, meal.selected.restaurant) }
      };
    })
  };
}

function currentPositions(plan: TripAssignedDailyPlan): Map<TripSelectedMeal["meal_type"], MealPosition> {
  return new Map(plan.selected_meals.map((meal) => [meal.meal_type, mealPosition(plan, meal)]));
}

function updatePlan(
  routes: TripRoutesResult,
  day: number,
  update: (plan: TripAssignedDailyPlan) => TripAssignedDailyPlan
): TripRoutesResult {
  return {
    ...routes,
    assigned_daily_plans: routes.assigned_daily_plans.map((plan) => (plan.daily_input.day === day ? update(plan) : plan))
  };
}

// 방문 순서에서 관광지를 한 칸 앞(-1)이나 뒤(+1)로 옮긴다
export function moveVisit(routes: TripRoutesResult, day: number, index: number, delta: -1 | 1): TripRoutesResult {
  return updatePlan(routes, day, (plan) => {
    const order = [...plan.optimized_route.ordered_place_ids];
    [order[index], order[index + delta]] = [order[index + delta], order[index]];
    return rebuildPlan(plan, order, plan.optimized_route.excluded_places, currentPositions(plan));
  });
}

// 관광지를 동선에서 뺀다. 그 관광지에 붙은 식사는 바로 앞 장소를 본 뒤(첫 관광지였으면 출발 직후)로 옮긴다
export function excludeVisit(routes: TripRoutesResult, day: number, placeId: string): TripRoutesResult {
  return updatePlan(routes, day, (plan) => {
    const index = plan.optimized_route.ordered_place_ids.indexOf(placeId);
    const order = plan.optimized_route.ordered_place_ids.filter((item) => item !== placeId);
    const previous: MealPosition =
      index > 0
        ? { kind: "visit", placeId: plan.optimized_route.ordered_place_ids[index - 1], timing: "after" }
        : { kind: "start" };
    const positions = new Map(
      [...currentPositions(plan)].map(([mealType, position]) => [
        mealType,
        position.kind === "visit" && position.placeId === placeId ? previous : position
      ])
    );
    return rebuildPlan(
      plan,
      order,
      [...plan.optimized_route.excluded_places, { place_id: placeId, reason: USER_EXCLUDED_REASON }],
      positions
    );
  });
}

// 뺀 관광지를 그날 맨 뒤에 다시 넣는다
export function includeVisit(routes: TripRoutesResult, day: number, placeId: string): TripRoutesResult {
  return updatePlan(routes, day, (plan) =>
    rebuildPlan(
      plan,
      [...plan.optimized_route.ordered_place_ids, placeId],
      plan.optimized_route.excluded_places.filter((item) => item.place_id !== placeId),
      currentPositions(plan)
    )
  );
}

// 식사를 고른 위치로 옮긴다
export function moveMeal(
  routes: TripRoutesResult,
  day: number,
  mealType: TripSelectedMeal["meal_type"],
  position: MealPosition
): TripRoutesResult {
  return updatePlan(routes, day, (plan) =>
    rebuildPlan(
      plan,
      plan.optimized_route.ordered_place_ids,
      plan.optimized_route.excluded_places,
      new Map([...currentPositions(plan), [mealType, position]])
    )
  );
}

// 식사에 고른 식당을 넣는다. 기준 장소와의 거리를 재고, 저장하면 서버가 고정으로 표시하므로 편집본에도 미리 표시한다.
// 지금 식당을 다시 고르면 바꾸지 않는다
export function setMealRestaurant(
  routes: TripRoutesResult,
  day: number,
  mealType: TripSelectedMeal["meal_type"],
  restaurant: TripMealRestaurant
): TripRoutesResult {
  return updatePlan(routes, day, (plan) => {
    const places = dayPlaces(plan.daily_input);
    return {
      ...plan,
      selected_meals: plan.selected_meals.map((meal) =>
        meal.meal_type !== mealType || meal.selected?.restaurant.google_place_id === restaurant.google_place_id
          ? meal
          : {
              ...meal,
              restaurant_id: restaurant.restaurant_id,
              selected: { restaurant, distance_m: restaurantDistanceM(places.get(meal.anchor_place_id)!, restaurant) },
              pinned: true,
              released_pin_note: null
            }
      )
    };
  });
}

export function mealPositionKey(position: MealPosition): string {
  return position.kind === "visit" ? `${position.timing}:${position.placeId}` : position.kind;
}

export interface MealPositionOption {
  key: string;
  label: string;
  position: MealPosition;
}

// 식사를 옮길 수 있는 위치를 하루 순서대로: 출발 직후, 관광지마다 보기 전·본 뒤, 도착 전
export function mealPositionOptions(plan: TripAssignedDailyPlan): MealPositionOption[] {
  const { start, end, stops } = plan.daily_input;
  const stopsById = new Map(stops.map((stop) => [stop.place_id, stop]));
  const options: MealPositionOption[] = [
    { key: "start", label: `${start.place_name} 근처 · 출발 직후`, position: { kind: "start" } }
  ];

  for (const placeId of plan.optimized_route.ordered_place_ids) {
    const name = stopsById.get(placeId)!.place_name;
    for (const timing of ["before", "after"] as const) {
      const position: MealPosition = { kind: "visit", placeId, timing };
      options.push({
        key: mealPositionKey(position),
        label: `${name} 근처 · ${timing === "before" ? "보기 전" : "본 뒤"}`,
        position
      });
    }
  }

  options.push({ key: "end", label: `${end.place_name} 근처 · 도착 전`, position: { kind: "end" } });
  return options;
}

// 점심이 저녁보다 뒤에 있는 날(서버도 저장을 거절한다)
export function mealOrderErrorDays(routes: TripRoutesResult): number[] {
  return routes.assigned_daily_plans
    .filter((plan) =>
      plan.selected_meals.some((meal, index) => index > 0 && meal.after_visit_count < plan.selected_meals[index - 1].after_visit_count)
    )
    .map((plan) => plan.daily_input.day);
}

function restaurantChoice(meal: TripSelectedMeal): TripRestaurantChoice | null {
  if (!meal.selected) {
    return null;
  }
  if (meal.restaurant_id !== null) {
    return { restaurant_id: meal.restaurant_id };
  }
  const { restaurant } = meal.selected;
  return {
    place: {
      place_id: restaurant.google_place_id,
      place_name: restaurant.name,
      latitude: restaurant.latitude,
      longitude: restaurant.longitude,
      address: restaurant.address
    }
  };
}

// 동선 편집 저장 형식(동선 계획이 있는 모든 날의 방문 순서와 식사)
export function toRouteEditDays(routes: TripRoutesResult): TripRouteEditDay[] {
  return routes.assigned_daily_plans.map((plan) => ({
    day: plan.daily_input.day,
    ordered_place_ids: plan.optimized_route.ordered_place_ids,
    meals: plan.selected_meals.map((meal) => ({
      meal_type: meal.meal_type,
      anchor_place_id: meal.anchor_place_id,
      after_visit_count: meal.after_visit_count,
      restaurant: restaurantChoice(meal)
    }))
  }));
}

// 저장할 내용(방문 순서와 식사)이 같은지
export function isSameRouteEdits(a: TripRoutesResult, b: TripRoutesResult): boolean {
  return JSON.stringify(toRouteEditDays(a)) === JSON.stringify(toRouteEditDays(b));
}
