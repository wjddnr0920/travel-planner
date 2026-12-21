// 여행에 찜한 식당: 화면이 들고 있는 찜 상태와, 찜한 식당을 장소로 넣을 때의 규칙

import type { FoodKind, RestaurantDetail, SavedRestaurant } from "../types";

// 찜 상태: 찜한 순서의 식당 ID와 서버가 준 식당 정보. 하트는 ID로 바로 바꿔 보여 주고(저장하지 못하면 되돌린다),
// 식당 정보는 서버 응답으로 채운다. 정보가 오기 전의 식당은 찜한 식당 칸에 아직 나오지 않는다
export interface SavedState {
  ids: string[];
  byId: ReadonlyMap<string, SavedRestaurant>;
}

export function savedStateFrom(restaurants: SavedRestaurant[]): SavedState {
  return {
    ids: restaurants.map((restaurant) => restaurant.restaurant_id),
    byId: new Map(restaurants.map((restaurant) => [restaurant.restaurant_id, restaurant]))
  };
}

// 식당 하나를 찜하거나(맨 뒤에 붙인다) 해제한 상태
export function withSavedId(state: SavedState, restaurantId: string, saved: boolean): SavedState {
  const others = state.ids.filter((id) => id !== restaurantId);
  return { ...state, ids: saved ? [...others, restaurantId] : others };
}

// 서버가 준 식당 정보를 더한다. 찜 여부는 바꾸지 않는다(응답이 늦게 와도 그 뒤에 누른 하트를 덮지 않는다)
export function withSavedDetails(state: SavedState, restaurants: SavedRestaurant[]): SavedState {
  const byId = new Map(state.byId);
  restaurants.forEach((restaurant) => byId.set(restaurant.restaurant_id, restaurant));
  return { ...state, byId };
}

// 찜한 순서대로 정보가 있는 식당
export function savedRestaurantList(state: SavedState): SavedRestaurant[] {
  return state.ids.flatMap((id) => {
    const restaurant = state.byId.get(id);
    return restaurant ? [restaurant] : [];
  });
}

// 찜한 식당이나 지도에서 찾은 우리 식당을 일차에 넣을 때의 종류. 주변 식당·카페로 넣을 때와 같은 규칙이다: 카페·디저트는 카페, 바는 바, 나머지는 식당(끼니)
export function savedFoodKind(restaurant: Pick<SavedRestaurant, "scope" | "category">): FoodKind {
  if (restaurant.scope === "카페·디저트") {
    return "cafe";
  }
  return restaurant.category === "바" ? "bar" : "restaurant";
}

// 일정 지도에서 누른 식당의 정보를 찜한 식당과 같은 모양으로 바꾼다. 찜한 식당과 같은 [일차에 넣기] 메뉴로 넣는다
export function detailAsSaved({
  restaurant_id,
  google_place_id,
  name,
  address,
  scope,
  category,
  latitude,
  longitude,
  photo
}: RestaurantDetail): SavedRestaurant {
  return { restaurant_id, google_place_id, name, address, scope, category, latitude, longitude, photo };
}
