"""B(동선 계획)의 결과를 일정 문서에 옮기는 노드.

계획한 날은 AI가 정한 순서대로 들를 곳과 식사를 놓고, 머무는 시간과 식사 시작 시각을 채운다.
사용자가 고른 식당과 직접 고친 머무는 시간은 그대로 둔다. AI가 뺀 곳과 넣지 못한 끼니는 이유와 함께 남긴다.
실패한 날은 순서를 그대로 두고 이유만 적는다.
"""

from uuid import uuid4

from backend.graphs.state import RouteStageState
from backend.models.itinerary import (
    ExcludedStop,
    ItineraryDay,
    ItineraryStop,
    MealRestaurant,
    MealStop,
    MissedMeal,
    StopStay,
    VisitStop,
)
from backend.models.routes import AssignedDailyPlan, AssignedMeal


def kept_or_ai_stay(stay: StopStay, minutes: int) -> StopStay:
    """직접 고친 시간은 그대로 두고, 아니면 AI가 정한 시간으로 바꾼다."""
    return stay if stay.source == "user" else StopStay(minutes=minutes, source="ai")


def planned_meal(meal: AssignedMeal, chosen: MealStop | None) -> MealStop:
    """AI가 자리와 시각을 정한 식사. chosen은 그 끼니에 사용자가 고른 식당이 있으면 그 칸이다."""
    planned_start = f"{meal.estimated_start_time:%H:%M}"
    if chosen is not None:
        return chosen.model_copy(update={
            "planned_start": planned_start,
            "stay": kept_or_ai_stay(chosen.stay, meal.duration_minutes),
        })
    return MealStop(
        id=uuid4().hex,
        kind="meal",
        meal_type=meal.meal_type,
        restaurant=meal.restaurant and MealRestaurant(**meal.restaurant.model_dump(include=set(MealRestaurant.model_fields))),
        planned_start=planned_start,
        chosen=False,
        stay=StopStay(minutes=meal.duration_minutes, source="ai"),
    )


def planned_day(day: ItineraryDay, plan: AssignedDailyPlan) -> ItineraryDay:
    """하루 계획대로 바꾼 일정. 전에 뺐던 곳도 이번 계획에 따라 순서에 넣거나 다시 뺀다."""
    route = plan.optimized_route
    visits: dict[str, VisitStop] = {
        stop.place_id: stop.model_copy(update={
            "stay": kept_or_ai_stay(stop.stay, plan.place_details[stop.place_id].stay_minutes),
        })
        for stop in day.visits_with_excluded()
    }
    chosen = {meal.meal_type: meal for meal in day.meals() if meal.chosen}

    stops: list[ItineraryStop] = []
    for visited_count in range(len(route.ordered_place_ids) + 1):
        # 관광지를 visited_count개 방문한 뒤의 식사
        stops += [
            planned_meal(meal, chosen.get(meal.meal_type))
            for meal in plan.meals
            if meal.after_visit_count == visited_count
        ]
        if visited_count < len(route.ordered_place_ids):
            stops.append(visits[route.ordered_place_ids[visited_count]])

    return day.model_copy(update={
        "stops": stops,
        "excluded": [ExcludedStop(place=visits[item.place_id], reason=item.reason) for item in route.excluded_places],
        "missed_meals": [MissedMeal(**meal.model_dump()) for meal in route.unallocated_meals],
        "ai_routed": True,
        "route_failure": None,
    })


def update_itinerary_node(state: RouteStageState) -> dict:
    itinerary = state["itinerary"]
    plans = {plan.daily_input.day: plan for plan in state["assigned_daily_plans"]}
    failures = {failure.day: failure.reason for failure in state["failed_route_days"]}

    days = []
    for day in itinerary.days:
        if day.day in plans:
            days.append(planned_day(day, plans[day.day]))
        elif day.day in failures:
            days.append(day.model_copy(update={"route_failure": failures[day.day]}))
        else:
            days.append(day)

    return {"itinerary": itinerary.model_copy(update={"days": days})}
