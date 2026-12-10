"""B(동선 계획) 단계의 여행 전체 음식점 배정 노드.

식사마다 기준 장소 반경 1,000m 안에서 식사 시간 내내 영업하는 음식점을 찾고, 없으면 2,000m, 3,000m로 넓힌다.
가능한 식당이 적은 슬롯부터 배정하고, 이번 여행에서 사용 횟수가 가장 적은 식당 중에서 무작위로 골라 중복을 줄인다.
탐욕적 배정이라 전역 최적해를 보장하지 않는다.
3,000m 안에도 식사 시간에 영업하는 후보가 없는 식사는 실패로 보지 않고 식당 없이 남긴다(추천 식당 없음).
날짜를 지정한 실행이면 그 날짜의 식사만 배정하고, 다시 계산하지 않는 날의 식당도 사용 횟수에 넣는다.
직접 일정의 고정 끼니(장소 페이지에서 고른 식당)는 동선 최적화가 넣은 식사에 그 식당을 그대로 두고 고른 식당으로 표시한다.
다시 계산하는 날에 사용자가 동선 화면에서 고른 식당이 있었으면 자동 배정보다 먼저 지킨다(같은 식사가 고정 끼니면
고정 끼니가 먼저다). 같은 식사가 있고 새 기준 장소에서 3,000m 안이며, 식사 시간에 영업하지 않는다고 확인되지 않으면
(영업시간 미확인 포함) 그대로 두고, 아니면 새로 배정하고 유지하지 못한 이유를 그 식사에 남긴다.
"""

import random
from collections import Counter

from backend.graphs.state import RouteStageState
from backend.models.routes import (
    AssignedDailyPlan,
    DailyPlanResult,
    MealPlan,
    RestaurantCandidate,
    RestaurantOption,
    RoutePlace,
    SelectedMeal,
)
from backend.rules import MEAL_RESTAURANT_RADII_M, RESTAURANT_ASSIGNMENT_SEED
from backend.services.restaurant_candidates import judge_meal_fit, restaurant_distance_m

MEAL_LABELS = {"lunch": "점심", "dinner": "저녁"}


def meal_minutes(meal: MealPlan) -> tuple[float, float]:
    """식사 시작·종료 시각(여행 날짜 0시 기준 분)."""
    start = (
        meal.estimated_start_time.hour * 60
        + meal.estimated_start_time.minute
        + meal.estimated_start_time.second / 60
        + meal.estimated_start_time.microsecond / 60_000_000
    )
    return start, start + meal.duration_minutes


def find_eligible(plan: DailyPlanResult, meal: MealPlan) -> dict[str, RestaurantCandidate]:
    """기준 장소 주변에서 식사 시간 내내 영업하는 음식점(Google Place ID별). 작은 반경부터 넓혀 처음 찾은 반경의 것만 둔다."""
    start, end = meal_minutes(meal)
    open_candidates = [
        candidate
        for candidate in plan.restaurant_candidates.get(meal.anchor_place_id, [])
        # 자동 배정은 식사 시간 내내 영업하는 음식점만 쓴다(영업시간 미확인 제외)
        if judge_meal_fit(plan.restaurant_details[candidate.restaurant_id].opening_intervals, start, end) == "open"
    ]

    for radius_m in MEAL_RESTAURANT_RADII_M:
        in_radius = {
            plan.restaurant_details[candidate.restaurant_id].google_place_id: candidate
            for candidate in open_candidates
            if candidate.distance_m <= radius_m
        }
        if in_radius:
            return in_radius

    return {}


def meal_anchor(plan: DailyPlanResult, meal: MealPlan) -> RoutePlace:
    """식사의 검색 기준 장소(출발지·관광지·도착지 중 하나)."""
    daily_input = plan.daily_input
    return next(
        place
        for place in [daily_input.start, *daily_input.stops, daily_input.end]
        if place.place_id == meal.anchor_place_id
    )


def keep_pinned(plan: DailyPlanResult, meal: MealPlan, pinned: RestaurantOption) -> RestaurantOption | str:
    """사용자가 고른 식당을 새 식사에 그대로 둘 수 있으면 새 기준 장소 기준의 선택을, 없으면 그 이유를 돌려준다."""
    restaurant = pinned.restaurant
    max_radius_m = max(MEAL_RESTAURANT_RADII_M)
    far_reason = f"새 기준 장소에서 {max_radius_m:,}m 안에 없어요"

    # 지도에서 직접 지정한 식당은 DB 후보에 없고 영업시간도 모르므로 거리만 본다
    if restaurant.restaurant_id is None:
        distance_m = restaurant_distance_m(meal_anchor(plan, meal), restaurant)
        if distance_m > max_radius_m:
            return far_reason
        return RestaurantOption(restaurant=restaurant, distance_m=distance_m)

    # DB 음식점은 새 기준 장소의 후보에서 찾아 그날 영업 구간으로 판정한다
    candidate = next(
        (
            item
            for item in plan.restaurant_candidates.get(meal.anchor_place_id, [])
            if item.restaurant_id == restaurant.restaurant_id
        ),
        None,
    )
    if candidate is None:
        return far_reason

    details = plan.restaurant_details[candidate.restaurant_id]
    if judge_meal_fit(details.opening_intervals, *meal_minutes(meal)) == "closed":
        return f"새 {MEAL_LABELS[meal.meal_type]} 시간에 영업하지 않아요"
    return RestaurantOption(restaurant=details, distance_m=candidate.distance_m)


def assign_trip_restaurants_node(state: RouteStageState) -> dict:
    """여행 전체 식사 슬롯을 대상으로 음식점 중복을 줄여 무작위 배정한다."""
    plans = sorted(state["daily_plans"], key=lambda p: p.daily_input.day)
    slots = []
    selected_by_slot: dict[tuple[int, int], SelectedMeal] = {}

    # 다시 계산하지 않는 날의 식당은 이미 쓴 것으로 센다
    usage = Counter(
        meal.selected.restaurant.google_place_id
        for plan in state["kept_assigned_plans"]
        for meal in plan.selected_meals
        if meal.selected is not None
    )
    # 다시 계산하는 날의 예전 배정에서 사용자가 고른 식당(고정한 식사는 항상 식당이 있다)
    pinned_by_slot = {
        (plan.daily_input.day, meal.meal_type): meal.selected
        for plan in state["replaced_assigned_plans"]
        for meal in plan.selected_meals
        if meal.pinned
    }

    for plan_index, plan in enumerate(plans):
        for meal_index, meal in enumerate(plan.optimized_route.meal_plans):
            # 고정 끼니(직접 일정)는 고른 식당 그대로 두고 사용 횟수에 넣는다
            if meal.fixed_place_id is not None:
                restaurant = plan.fixed_restaurants[meal.fixed_place_id]
                selected_by_slot[(plan_index, meal_index)] = SelectedMeal(
                    **meal.model_dump(),
                    restaurant_id=restaurant.restaurant_id,
                    selected=RestaurantOption(
                        restaurant=restaurant,
                        distance_m=restaurant_distance_m(meal_anchor(plan, meal), restaurant),
                    ),
                    pinned=True,
                )
                usage[restaurant.google_place_id] += 1
                continue

            released_note = None
            pinned = pinned_by_slot.get((plan.daily_input.day, meal.meal_type))

            # 고른 식당을 둘 수 있으면 그대로 두고 사용 횟수에 넣는다
            if pinned is not None:
                kept = keep_pinned(plan, meal, pinned)
                if isinstance(kept, RestaurantOption):
                    selected_by_slot[(plan_index, meal_index)] = SelectedMeal(
                        **meal.model_dump(),
                        restaurant_id=kept.restaurant.restaurant_id,
                        selected=kept,
                        pinned=True,
                    )
                    usage[kept.restaurant.google_place_id] += 1
                    continue
                released_note = f"고른 식당({pinned.restaurant.name})을 유지하지 못했어요: {kept}"

            eligible = find_eligible(plan, meal)

            # 후보가 없으면 배정 대상에서 빼고 식사 슬롯만 남긴다
            if not eligible:
                selected_by_slot[(plan_index, meal_index)] = SelectedMeal(
                    **meal.model_dump(),
                    restaurant_id=None,
                    selected=None,
                    released_pin_note=released_note,
                )
                continue

            slots.append((plan_index, meal_index, eligible, released_note))

    # 희소 후보부터 배정. 동률은 날짜/일차/식사 순서로 고정하여
    # 병렬 계획 완료 순서에 영향을 받지 않게 한다.
    slots.sort(key=lambda item: (
        len(item[2]),
        plans[item[0]].daily_input.travel_date,
        plans[item[0]].daily_input.day,
        item[1],
    ))

    # 다른 코드의 난수에 영향을 주지 않도록 별도 생성기 사용
    rng = random.Random(RESTAURANT_ASSIGNMENT_SEED)

    for plan_index, meal_index, eligible, released_note in slots:
        # 사용 횟수가 가장 적은 음식점 중에서 무작위 선택
        least_usage = min(usage[google_id] for google_id in eligible)
        choices = sorted(
            google_id
            for google_id in eligible
            if usage[google_id] == least_usage
        )
        google_id = rng.choice(choices)
        candidate = eligible[google_id]
        plan = plans[plan_index]
        meal = plan.optimized_route.meal_plans[meal_index]

        selected_by_slot[(plan_index, meal_index)] = SelectedMeal(
            **meal.model_dump(),
            restaurant_id=candidate.restaurant_id,
            selected=RestaurantOption(
                restaurant=plan.restaurant_details[candidate.restaurant_id],
                distance_m=candidate.distance_m,
            ),
            released_pin_note=released_note,
        )
        usage[google_id] += 1

    # 배정 처리 순서와 무관하게 원래 식사 슬롯 순서로 복구한다.
    assigned = []
    for plan_index, plan in enumerate(plans):
        assigned.append(AssignedDailyPlan(
            daily_input=plan.daily_input,
            place_details=plan.place_details,
            optimized_route=plan.optimized_route,
            selected_meals=[
                selected_by_slot[(plan_index, meal_index)]
                for meal_index in range(len(plan.optimized_route.meal_plans))
            ],
        ))
    return {"assigned_daily_plans": assigned}
