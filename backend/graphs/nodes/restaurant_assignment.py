"""B(동선 계획) 단계의 여행 전체 음식점 배정 노드.

식사마다 기준 장소 반경 1,000m 안에서 식사 시간 내내 영업하는 음식점을 찾고, 없으면 2,000m, 3,000m로 넓힌다.
가능한 식당이 적은 슬롯부터 배정하고, 이번 여행에서 사용 횟수가 가장 적은 식당 중에서 무작위로 골라 중복을 줄인다.
탐욕적 배정이라 전역 최적해를 보장하지 않는다.
3,000m 안에도 식사 시간에 영업하는 후보가 없는 식사는 실패로 보지 않고 식당 없이 남긴다(추천 식당 없음).
날짜를 지정한 실행이면 그 날짜의 식사만 배정하고, 계획하지 않는 날의 식당도 사용 횟수에 넣는다.
고정 식사(사용자가 고른 식당)는 동선 최적화가 넣은 식사에 그 식당을 그대로 둔다.
"""

import random
from collections import Counter

from backend.graphs.state import RouteStageState
from backend.models.routes import (
    AssignedDailyPlan,
    AssignedMeal,
    DailyPlanResult,
    MealPlan,
    RestaurantCandidate,
    RestaurantDetails,
)
from backend.rules import MEAL_RESTAURANT_RADII_M, RESTAURANT_ASSIGNMENT_SEED
from backend.services.restaurant_candidates import judge_meal_fit


def find_eligible(plan: DailyPlanResult, meal: MealPlan) -> dict[str, RestaurantCandidate]:
    """기준 장소 주변에서 식사 시간 내내 영업하는 음식점(Google Place ID별). 작은 반경부터 넓혀 처음 찾은 반경의 것만 둔다."""
    # 식사 시작·종료 시각(여행 날짜 0시 기준 분)
    start = meal.estimated_start_time.hour * 60 + meal.estimated_start_time.minute
    end = start + meal.duration_minutes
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


def assign_trip_restaurants_node(state: RouteStageState) -> dict:
    """여행 전체 식사 슬롯을 대상으로 음식점 중복을 줄여 무작위 배정한다."""
    plans = sorted(state["daily_plans"], key=lambda p: p.daily_input.day)
    slots = []
    assigned: dict[tuple[int, int], RestaurantDetails | None] = {}

    # 이번에 계획하지 않는 날의 식당은 이미 쓴 것으로 센다
    usage = Counter(
        meal.restaurant.google_place_id
        for day in state["itinerary"].days
        if day.day not in state["days"]
        for meal in day.meals()
        if meal.restaurant is not None
    )

    for plan_index, plan in enumerate(plans):
        for meal_index, meal in enumerate(plan.optimized_route.meal_plans):
            # 고정 식사는 고른 식당 그대로 두고 사용 횟수에 넣는다
            if meal.fixed_place_id is not None:
                assigned[(plan_index, meal_index)] = plan.fixed_restaurants[meal.fixed_place_id]
                usage[meal.fixed_place_id] += 1
                continue

            eligible = find_eligible(plan, meal)

            # 후보가 없으면 배정 대상에서 빼고 식사 슬롯만 남긴다
            if eligible:
                slots.append((plan_index, meal_index, eligible))
            else:
                assigned[(plan_index, meal_index)] = None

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

    for plan_index, meal_index, eligible in slots:
        # 사용 횟수가 가장 적은 음식점 중에서 무작위 선택
        least_usage = min(usage[google_id] for google_id in eligible)
        choices = sorted(
            google_id
            for google_id in eligible
            if usage[google_id] == least_usage
        )
        google_id = rng.choice(choices)
        assigned[(plan_index, meal_index)] = plans[plan_index].restaurant_details[eligible[google_id].restaurant_id]
        usage[google_id] += 1

    # 배정 처리 순서와 무관하게 원래 식사 슬롯 순서로 복구한다.
    return {
        "assigned_daily_plans": [
            AssignedDailyPlan(
                daily_input=plan.daily_input,
                place_details=plan.place_details,
                optimized_route=plan.optimized_route,
                meals=[
                    AssignedMeal(**meal.model_dump(), restaurant=assigned[(plan_index, meal_index)])
                    for meal_index, meal in enumerate(plan.optimized_route.meal_plans)
                ],
            )
            for plan_index, plan in enumerate(plans)
        ]
    }
