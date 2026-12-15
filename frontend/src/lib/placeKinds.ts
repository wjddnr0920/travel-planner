// Google 장소 종류로 먹고 마시는 곳과 숙박하는 곳(호텔 등)을 나눈다. 관광지 추가(검색·지도)와 주변 식당·카페 창의 지도 고르기에 쓴다.
// 종류 목록(types)은 순서가 요청마다 바뀔 수 있어(같은 장소도 일식당·화과자가 앞뒤로 바뀐다), 순서와 상관없이 들어 있는 종류로 정한다:
// 카페·디저트 종류가 있으면 카페, 이자카야·야키토리면 식당, 바 종류가 있으면 바, 식당 종류가 있으면 식당이다.
// DB 식당 55곳, DB에 없는 나카타니도(화과자), 관광지 10곳으로 맞춰 보면 모두 맞다.
// 관광지 추가는 대표 종류(primaryType)를 먼저 본다(foodKindOfPlace). 쇼핑몰처럼 안에 카페·식당이 있는 곳은
// 종류 목록에 카페·식당이 섞여 있기 때문이다(캐널시티 하카타는 대표 종류가 쇼핑몰인데 목록에 아이스크림·카페·식당이 있다)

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

// 술을 함께 파는 끼니 식당(이자카야·야키토리·가스트로펍). 바 종류가 같이 붙어도 식당이다
const DRINKING_MEAL_TYPES = ["japanese_izakaya_restaurant", "yakitori_restaurant", "gastropub"];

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

// 끼니 식당. 이 밖에 "_restaurant"로 끝나는 종류도 식당이다(디저트 전문 음식점은 위에서 카페로 정한다).
// Google 장소 종류 표의 음식·음료 중 양조장(brewery)·와이너리(winery)·초콜릿 공장(chocolate_factory)은
// 견학·구경하는 곳이라 넣지 않는다(관광지)
const MEAL_TYPES = [
  "restaurant",
  "steak_house",
  "noodle_shop",
  "food_court",
  "diner",
  "cafeteria",
  "bar_and_grill",
  "bistro",
  "salad_shop",
  "sandwich_shop",
  "deli",
  "kebab_shop",
  "snack_bar",
  "hot_dog_stand",
  "meal_takeaway",
  "meal_delivery",
  "pizza_delivery"
];

// 성격을 말하지 않는 넓은 대표 종류(Google 장소 종류 표 B의 건물·음식 등). 식당 표에는 대표 종류가 건물인
// 우동·중식 가게도 있어, 대표 종류가 이런 종류면 종류 목록으로 나눈다
const BROAD_PRIMARY_TYPES = ["food", "premise", "subpremise", "establishment", "point_of_interest"];

function hasAny(types: string[], candidates: string[]): boolean {
  return types.some((type) => candidates.includes(type));
}

// 먹고 마시는 곳이면 그 종류, 아니면(관광지) null
function foodKindFromTypes(types: string[]): FoodKind | null {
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

// 관광지 추가(검색·지도)로 고른 곳: 먹고 마시는 곳이면 그 종류, 아니면(관광지) null.
// 대표 종류가 있으면 대표 종류만 본다. 대표 종류가 식당·카페·바가 아니면 관광지다(시장·식품점·주류 판매점·차 가게처럼
// 들러서 사거나 구경하는 곳도 관광지로 본다). 대표 종류가 없거나 넓은 종류면 종류 목록으로 나눈다
export function foodKindOfPlace(primaryType: string | undefined, types: string[]): FoodKind | null {
  return primaryType && !BROAD_PRIMARY_TYPES.includes(primaryType)
    ? foodKindFromTypes([primaryType])
    : foodKindFromTypes(types);
}

// 숙박하는 곳(Google 장소 종류 표 A의 숙박 중 호텔·료칸·호스텔 같은 곳. 캠핑장·RV 파크 등은 뺀다)
const LODGING_TYPES = [
  "lodging",
  "hotel",
  "resort_hotel",
  "extended_stay_hotel",
  "motel",
  "inn",
  "japanese_inn",
  "budget_japanese_inn",
  "hostel",
  "guest_house",
  "bed_and_breakfast",
  "private_guest_room",
  "cottage",
  "farmstay"
];

// 관광지 추가(검색·지도)로 고른 곳이 숙소로 정할 곳(호텔 등)인지. 먹고 마시는 곳처럼 대표 종류가 있으면 대표 종류만 보고,
// 대표 종류가 없거나 넓은 종류면 종류 목록에 숙박(lodging)이 있는지 본다(숙소 고르기 창도 lodging으로 검색한다)
export function isLodgingPlace(primaryType: string | undefined, types: string[]): boolean {
  return primaryType && !BROAD_PRIMARY_TYPES.includes(primaryType) ? LODGING_TYPES.includes(primaryType) : types.includes("lodging");
}

// 주변 식당 창의 지도에서 고른 곳: 이자카야·야키토리·가스트로펍이 아닌데 바 종류가 있으면 바, 아니면 식당이다(카페 종류는 보지 않는다).
// 바를 가르는 기준은 관광지 추가의 종류 목록 판정(foodKindFromTypes)과 같다
export function restaurantKindFromTypes(types: string[]): "restaurant" | "bar" {
  return !hasAny(types, DRINKING_MEAL_TYPES) && hasAny(types, BAR_TYPES) ? "bar" : "restaurant";
}

// 주변 카페 창의 지도에서 고른 곳: 카페·디저트 종류 없이 바 종류가 있으면 바, 아니면 카페다(식당 종류는 보지 않는다)
export function drinkKindFromTypes(types: string[]): "cafe" | "bar" {
  return !hasAny(types, CAFE_TYPES) && hasAny(types, BAR_TYPES) ? "bar" : "cafe";
}
