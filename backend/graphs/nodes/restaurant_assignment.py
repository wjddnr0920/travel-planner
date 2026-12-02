"""B(동선 계획) 단계의 여행 전체 음식점 배정 노드.

모든 날짜의 식사 시간 전체에 영업하는 후보를 추린다. 후보는 기준 장소 반경 1,000m 이내 전체이며,
같은 Google Place ID는 하나로 묶는다. 가능한 식당이 적은 슬롯부터 배정하고, 이번 여행에서 사용 횟수가
가장 적은 식당 중에서 무작위로 골라 중복을 줄인다. 식사마다 선택 식당과 같은 조건에서 고를 수 있었던
나머지 식당(대체 식당, 거리순)을 남긴다. 탐욕적 배정이라 전역 최적해를 보장하지 않는다.
식사 시간에 영업하는 후보가 없는 식사는 실패로 보지 않고 식당 없이 남긴다(추천 식당 없음).
날짜를 지정한 실행이면 그 날짜의 식사만 배정하고, 다시 계산하지 않는 날의 식당도 사용 횟수에 넣는다.
"""

import random
from collections import Counter

from backend.graphs.state import RouteStageState
from backend.models.routes import (
    AssignedDailyPlan,
    RestaurantCandidate,
    RestaurantOption,
    SelectedMeal,
)
from backend.rules import RESTAURANT_ASSIGNMENT_SEED
from backend.services.restaurant_candidates import judge_meal_fit


def assign_trip_restaurants_node(state: RouteStageState) -> dict:
    """여행 전체 식사 슬롯을 대상으로 음식점 중복을 줄여 무작위 배정한다."""
    plans = sorted(state["daily_plans"], key=lambda p: p.daily_input.day)
    slots = []
    selected_by_slot: dict[tuple[int, int], SelectedMeal] = {}

    for plan_index, plan in enumerate(plans):
        for meal_index, meal in enumerate(plan.optimized_route.meal_plans):
            start = (
                meal.estimated_start_time.hour * 60
                + meal.estimated_start_time.minute
                + meal.estimated_start_time.second / 60
                + meal.estimated_start_time.microsecond / 60_000_000
            )
            end = start + meal.duration_minutes

            # 같은 Google Place ID의 중복 DB 행은 한 식당으로 계산한다.
            eligible = {}
            for candidate in plan.restaurant_candidates.get(meal.anchor_place_id, []):
                details = plan.restaurant_details[candidate.restaurant_id]
                google_id = details.google_place_id
                # 자동 배정은 식사 시간 내내 영업하는 음식점만 쓴다(영업시간 미확인 제외)
                if judge_meal_fit(details.opening_intervals, start, end) != "open":
                    continue
                previous = eligible.get(google_id)
                if previous is None or (candidate.distance_m, candidate.restaurant_id) < (
                    previous.distance_m, previous.restaurant_id
                ):
                    eligible[google_id] = candidate

            # 후보가 없으면 배정 대상에서 빼고 식사 슬롯만 남긴다
            if not eligible:
                selected_by_slot[(plan_index, meal_index)] = SelectedMeal(
                    **meal.model_dump(),
                    restaurant_id=None,
                    selected=None,
                )
                continue

            slots.append((plan_index, meal_index, eligible))

    # 희소 후보부터 배정. 동률은 날짜/일차/식사 순서로 고정하여
    # 병렬 계획 완료 순서에 영향을 받지 않게 한다.
    slots.sort(key=lambda item: (
        len(item[2]),
        plans[item[0]].daily_input.travel_date,
        plans[item[0]].daily_input.day,
        item[1],
    ))
    # 다시 계산하지 않는 날의 식당은 이미 쓴 것으로 센다
    usage = Counter(
        meal.selected.restaurant.google_place_id
        for plan in state["kept_assigned_plans"]
        for meal in plan.selected_meals
        if meal.selected is not None
    )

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
        candidate = eligible[google_id]
        plan = plans[plan_index]
        meal = plan.optimized_route.meal_plans[meal_index]

        def to_option(item: RestaurantCandidate) -> RestaurantOption:
            return RestaurantOption(
                restaurant=plan.restaurant_details[item.restaurant_id],
                distance_m=item.distance_m,
            )

        # 선택되지 않은 식사 가능 음식점을 대체 식당으로 거리순 저장
        alternatives = sorted(
            (item for other_id, item in eligible.items() if other_id != google_id),
            key=lambda item: (item.distance_m, item.restaurant_id),
        )

        selected_by_slot[(plan_index, meal_index)] = SelectedMeal(
            **meal.model_dump(),
            restaurant_id=candidate.restaurant_id,
            selected=to_option(candidate),
            alternatives=[to_option(item) for item in alternatives],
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
