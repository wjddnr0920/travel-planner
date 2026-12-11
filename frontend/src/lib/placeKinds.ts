// Google 장소 종류(types)로 먹고 마시는 곳을 나눈다. 관광지 추가(검색·지도)와 주변 식당·카페 창의 지도 고르기에 쓴다.
// types의 순서는 요청마다 바뀔 수 있어(같은 장소도 일식당·화과자가 앞뒤로 바뀐다), 순서와 상관없이 들어 있는 종류로 정한다:
// 카페·디저트 종류가 있으면 카페, 이자카야·야키토리면 식당, 바 종류가 있으면 바, 식당 종류가 있으면 식당이다.
// DB 식당 55곳, DB에 없는 나카타니도(화과자), 관광지 10곳으로 맞춰 보면 모두 맞다

import type { FoodKind } from "../types";

// 카페·디저트·빵·화과자. 디저트 전문 음식점(dessert_restaurant)도 카페로 본다
const CAFE_TYPES = [
  "cafe",
  "coffee_shop",
  "coffee_roastery",
  "coffee_stand",
  "tea_house",
  "bakery",
  "pastry_shop",
  "cake_shop",
  "dessert_shop",
  "dessert_restaurant",
  "ice_cream_shop",
  "donut_shop",
  "confectionery",
  "chocolate_shop",
  "candy_store",
  "juice_shop",
  "acai_shop",
  "bagel_shop",
  "cat_cafe",
  "dog_cafe"
];

// 술을 함께 파는 끼니 식당(이자카야·야키토리). 바 종류가 같이 붙어도 식당이다
const DRINKING_MEAL_TYPES = ["japanese_izakaya_restaurant", "yakitori_restaurant"];

const BAR_TYPES = [
  "bar",
  "pub",
  "wine_bar",
  "cocktail_bar",
  "lounge_bar",
  "brewpub",
  "beer_garden",
  "sports_bar",
  "irish_pub",
  "hookah_bar"
];

// 끼니 식당. 이 밖에 "_restaurant"로 끝나는 종류도 식당이다(디저트 전문 음식점은 위에서 카페로 정한다)
const MEAL_TYPES = [
  "restaurant",
  "steak_house",
  "noodle_shop",
  "food_court",
  "diner",
  "cafeteria",
  "bar_and_grill",
  "salad_shop",
  "sandwich_shop",
  "deli",
  "meal_takeaway"
];

function hasAny(types: string[], candidates: string[]): boolean {
  return types.some((type) => candidates.includes(type));
}

// 먹고 마시는 곳이면 그 종류, 아니면(관광지) null
export function foodKindFromTypes(types: string[]): FoodKind | null {
  if (hasAny(types, CAFE_TYPES)) {
    return "cafe";
  }
  if (hasAny(types, DRINKING_MEAL_TYPES)) {
    return "restaurant";
  }
  if (hasAny(types, BAR_TYPES)) {
    return "bar";
  }
  if (hasAny(types, MEAL_TYPES) || types.some((type) => type.endsWith("_restaurant"))) {
    return "restaurant";
  }
  return null;
}

// 주변 식당 창의 지도에서 고른 곳: 이자카야·야키토리가 아닌데 바 종류가 있으면 바, 아니면 식당이다(카페 종류는 보지 않는다).
// 바를 가르는 기준은 관광지 추가 검색(foodKindFromTypes)과 같다
export function restaurantKindFromTypes(types: string[]): "restaurant" | "bar" {
  return !hasAny(types, DRINKING_MEAL_TYPES) && hasAny(types, BAR_TYPES) ? "bar" : "restaurant";
}

// 주변 카페 창의 지도에서 고른 곳: 카페·디저트 종류 없이 바 종류가 있으면 바, 아니면 카페다(식당 종류는 보지 않는다)
export function drinkKindFromTypes(types: string[]): "cafe" | "bar" {
  return !hasAny(types, CAFE_TYPES) && hasAny(types, BAR_TYPES) ? "bar" : "cafe";
}
