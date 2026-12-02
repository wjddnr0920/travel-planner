"""동선 편집 저장: 편집 형식, 검증, 저장된 동선 결과와 합치기.

화면은 동선 계획이 있는 날마다 방문 순서와 식사(기준 장소·위치·식당)만 보내고, 나머지
(하루 입력, 관람 정보, 동선 이유, 식사 예상 시각·소요 시간)는 저장된 동선 결과에서 가져온다.
식사 규칙은 B가 동선 최적화 응답에 쓰는 규칙과 같다(기준 장소, 위치 범위, 점심이 저녁보다 앞).
식당을 바꾸면 DB 음식점은 다시 읽어 그날 영업 구간을 채우고, 기준 장소와의 거리를 계산해 고정(pinned)으로 표시한다.
"""

from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field, model_validator

from backend.graphs.state import RouteStageOutput
from backend.models.routes import (
    AssignedDailyPlan,
    ExcludedPlace,
    MealPlan,
    RestaurantDetails,
    RestaurantOption,
    RoutePlace,
    SelectedMeal,
)
from backend.models.trip_input import SelectedPlace
from backend.repositories.restaurants import RestaurantRepository
from backend.services.restaurant_candidates import load_restaurant_details
from backend.services.transit import straight_distance_km

# 사용자가 동선에서 뺀 관광지의 이유(B가 뺀 관광지는 B의 이유를 그대로 둔다)
USER_EXCLUDED_REASON = "직접 뺐어요"

MEAL_LABELS = {"lunch": "점심", "dinner": "저녁"}


class RestaurantChoice(BaseModel):
    """식사의 식당. DB 음식점은 ID만, 지도에서 직접 지정한 식당은 장소를 보낸다."""

    restaurant_id: str | None = Field(default=None, pattern=r"^\d+$", description="DB 음식점 고유 ID")
    place: SelectedPlace | None = Field(default=None, description="지도에서 직접 지정한 식당(DB에 없음)")

    @model_validator(mode="after")
    def check_one_source(self) -> "RestaurantChoice":
        if (self.restaurant_id is None) == (self.place is None):
            raise ValueError("식당은 DB 음식점 ID와 직접 지정한 장소 중 하나만 보냅니다.")
        return self


class MealEdit(BaseModel):
    meal_type: Literal["lunch", "dinner"]
    anchor_place_id: str = Field(description="음식점 검색 기준 장소. 출발지·도착지·방문하는 관광지 중 하나")
    after_visit_count: int = Field(ge=0, description="식사 전에 방문한 관광지 수")
    restaurant: RestaurantChoice | None = Field(description="None이면 식당 없이(기준 장소 주변에서 식사)")


class DayRouteEdit(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    ordered_place_ids: list[str] = Field(description="방문 순서. 동선에서 뺀 관광지는 넣지 않는다")
    meals: list[MealEdit] = Field(description="그날 식사. 종류는 저장된 동선과 같아야 한다")


def apply_route_edit(
    routes: RouteStageOutput,
    days: list[DayRouteEdit],
    restaurants: RestaurantRepository,
) -> RouteStageOutput:
    """편집한 방문 순서와 식사를 저장된 동선 결과에 합친다. 규칙을 어기면 422."""
    plans = routes["assigned_daily_plans"]

    if [day.day for day in days] != [plan.daily_input.day for plan in plans]:
        raise HTTPException(status_code=422, detail="동선 계획이 있는 날을 모두 일차순으로 보내야 합니다.")

    for plan, day in zip(plans, days, strict=True):
        check_day_edit(plan, day)

    # 저장된 식당에서 바꾼 DB 음식점만 다시 읽는다
    picked_ids = sorted(
        {
            meal.restaurant.restaurant_id
            for plan, day in zip(plans, days, strict=True)
            for stored, meal in zip(plan.selected_meals, day.meals, strict=True)
            if meal.restaurant is not None
            and meal.restaurant.restaurant_id is not None
            and not is_same_restaurant(stored, meal.restaurant)
        },
        key=int,
    )
    rows_by_id = {row["restaurant_id"]: row for row in restaurants.fetch_restaurants(picked_ids)}
    missing = [restaurant_id for restaurant_id in picked_ids if restaurant_id not in rows_by_id]
    if missing:
        raise HTTPException(status_code=422, detail=f"없는 음식점입니다: {', '.join(missing)}")

    return {
        **routes,
        "assigned_daily_plans": [
            merge_day_edit(plan, day, rows_by_id, restaurants)
            for plan, day in zip(plans, days, strict=True)
        ],
    }


def check_day_edit(plan: AssignedDailyPlan, day: DayRouteEdit) -> None:
    """하루 편집의 방문 순서와 식사 규칙을 확인한다(422)."""
    daily_input = plan.daily_input
    label = f"{day.day}일차"
    order = day.ordered_place_ids
    stop_ids = {stop.place_id for stop in daily_input.stops}

    if len(set(order)) != len(order) or not set(order) <= stop_ids:
        raise HTTPException(
            status_code=422,
            detail=f"{label}: 방문 순서에는 그날 관광지를 중복 없이 넣어야 합니다.",
        )

    if [meal.meal_type for meal in day.meals] != [meal.meal_type for meal in plan.selected_meals]:
        raise HTTPException(
            status_code=422,
            detail=f"{label}: 식사는 저장된 동선과 같은 종류로 보내야 합니다.",
        )

    anchor_ids = {daily_input.start.place_id, daily_input.end.place_id, *order}
    previous_count = 0

    for meal in day.meals:
        meal_label = f"{label} {MEAL_LABELS[meal.meal_type]}"

        if meal.anchor_place_id not in anchor_ids:
            raise HTTPException(
                status_code=422,
                detail=f"{meal_label}: 기준 장소는 출발지·도착지·방문하는 관광지 중 하나여야 합니다.",
            )
        if meal.after_visit_count > len(order):
            raise HTTPException(
                status_code=422,
                detail=f"{meal_label}: 식사 위치({meal.after_visit_count})가 방문 목록 범위(0~{len(order)})를 벗어났습니다.",
            )
        if meal.after_visit_count < previous_count:
            raise HTTPException(
                status_code=422,
                detail=f"{meal_label}: 식사 위치가 앞 식사보다 앞입니다. 점심이 저녁보다 앞이어야 합니다.",
            )
        previous_count = meal.after_visit_count


def is_same_restaurant(stored: SelectedMeal, choice: RestaurantChoice | None) -> bool:
    """편집한 식당이 저장된 식사의 식당과 같은지(식당 없음끼리도 같다)."""
    if choice is None or stored.selected is None:
        return choice is None and stored.selected is None
    if choice.restaurant_id is not None:
        return choice.restaurant_id == stored.restaurant_id
    return stored.restaurant_id is None and choice.place.place_id == stored.selected.restaurant.google_place_id


def restaurant_distance_m(anchor: RoutePlace, restaurant: RestaurantDetails) -> float:
    """식사 기준 장소에서 음식점까지의 직선거리(m)."""
    restaurant_place = RoutePlace(
        place_type="restaurant",
        place_name=restaurant.name,
        place_id=restaurant.google_place_id,
        latitude=restaurant.latitude,
        longitude=restaurant.longitude,
        address=restaurant.address,
    )
    return straight_distance_km(anchor, restaurant_place) * 1000


def merge_day_edit(
    plan: AssignedDailyPlan,
    day: DayRouteEdit,
    rows_by_id: dict[str, dict],
    restaurants: RestaurantRepository,
) -> AssignedDailyPlan:
    """확인한 하루 편집을 저장된 하루 계획에 합친다."""
    daily_input = plan.daily_input
    route = plan.optimized_route
    order = day.ordered_place_ids

    places_by_id = {
        place.place_id: place
        for place in [daily_input.start, *daily_input.stops, daily_input.end]
    }

    # 새로 고른 DB 음식점의 상세와 그날 영업 구간
    picked_details = load_restaurant_details(
        restaurants,
        [
            rows_by_id[meal.restaurant.restaurant_id]
            for stored, meal in zip(plan.selected_meals, day.meals, strict=True)
            if meal.restaurant is not None
            and meal.restaurant.restaurant_id is not None
            and not is_same_restaurant(stored, meal.restaurant)
        ],
        daily_input.travel_date,
    )

    meals = [
        merge_meal_edit(stored, meal, places_by_id[meal.anchor_place_id], picked_details)
        for stored, meal in zip(plan.selected_meals, day.meals, strict=True)
    ]

    # 이미 뺀 관광지는 이유(B의 이유나 직접 뺐다는 기록)와 순서를 그대로 두고, 새로 뺀 관광지는 직접 뺐다고 적는다.
    # 편집 없이 저장한 날은 동선 결과가 그대로여야 시간표의 바뀐 날 계산에 걸리지 않는다
    excluded = [item for item in route.excluded_places if item.place_id not in order]
    already_excluded = {item.place_id for item in route.excluded_places}
    excluded += [
        ExcludedPlace(place_id=stop.place_id, reason=USER_EXCLUDED_REASON)
        for stop in daily_input.stops
        if stop.place_id not in order and stop.place_id not in already_excluded
    ]

    return plan.model_copy(
        update={
            "optimized_route": route.model_copy(
                update={
                    "ordered_place_ids": order,
                    "meal_plans": [
                        MealPlan(**meal.model_dump(include=set(MealPlan.model_fields)))
                        for meal in meals
                    ],
                    "excluded_places": excluded,
                }
            ),
            "selected_meals": meals,
        }
    )


def merge_meal_edit(
    stored: SelectedMeal,
    meal: MealEdit,
    anchor: RoutePlace,
    picked_details: dict[str, RestaurantDetails],
) -> SelectedMeal:
    """식사 하나의 편집을 합친다. 예상 시각·소요 시간은 저장된 값을 쓴다.

    식당이 그대로면 고정 여부를 유지하고, 기준 장소가 바뀌었으면 거리를 다시 계산한다.
    대체 식당 목록은 기준 장소나 식당이 바뀌면 비운다(식당 바꾸기 화면은 후보 조회 API를 쓴다).
    """
    plan_fields = {
        "meal_type": meal.meal_type,
        "after_visit_count": meal.after_visit_count,
        "anchor_place_id": meal.anchor_place_id,
        "estimated_start_time": stored.estimated_start_time,
        "duration_minutes": stored.duration_minutes,
    }
    anchor_changed = meal.anchor_place_id != stored.anchor_place_id

    if is_same_restaurant(stored, meal.restaurant):
        selected = stored.selected
        if selected is not None and anchor_changed:
            selected = RestaurantOption(
                restaurant=selected.restaurant,
                distance_m=restaurant_distance_m(anchor, selected.restaurant),
            )
        return SelectedMeal(
            **plan_fields,
            restaurant_id=stored.restaurant_id,
            selected=selected,
            alternatives=[] if anchor_changed else stored.alternatives,
            pinned=stored.pinned,
        )

    choice = meal.restaurant

    # 식당을 비우면 기준 장소 주변에서 식사하는 것으로 둔다
    if choice is None:
        return SelectedMeal(**plan_fields, restaurant_id=None, selected=None)

    if choice.restaurant_id is not None:
        details = picked_details[choice.restaurant_id]
    else:
        # 지도에서 직접 지정한 식당은 영업시간을 모른다(추가 조회 없음)
        details = RestaurantDetails(
            restaurant_id=None,
            google_place_id=choice.place.place_id,
            name=choice.place.place_name,
            latitude=choice.place.latitude,
            longitude=choice.place.longitude,
            address=choice.place.address,
        )

    return SelectedMeal(
        **plan_fields,
        restaurant_id=details.restaurant_id,
        selected=RestaurantOption(restaurant=details, distance_m=restaurant_distance_m(anchor, details)),
        pinned=True,
    )
