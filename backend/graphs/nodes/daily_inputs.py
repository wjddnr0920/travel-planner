"""B(동선 계획) 단계의 일차별 입력 구성 노드.

일정 문서에서 계획할 날마다 들를 곳과 고른 식당, 출발·도착 장소를 하루 입력으로 묶는다.
날짜별 활동 가능 시간과 끼니는 여행 입력의 판정(`build_trip_days`)을 그대로 쓰고, 장소가 없는 날도 포함한다.
전에 AI가 동선에서 뺀 곳도 함께 넘겨 다시 살펴보게 한다.
사용자가 요청하거나 직접 넣은 곳은 요청 장소로, 고른 식당은 고른 끼니의 고정 식사로 넘긴다.
머무는 시간을 직접 고쳤거나 AI가 이미 조사한 곳은 그 시간을 그대로 쓰게 한다.
권장 도시 방문 순서는 그날 들를 곳들의 도시를 순서대로 모은 것이다(도시가 없는 곳은 건너뛴다).
"""

from backend.graphs.route_places import PLACE_FIELDS, day_anchors, restaurant_place
from backend.graphs.state import DailyRouteInputsUpdate, RouteStageState
from backend.models.itinerary import DRINK_ACTIVITIES, MealStop, VisitStop
from backend.models.routes import DailyRouteInput, FixedMeal, RouteStop


def route_stop(stop: VisitStop) -> RouteStop:
    return RouteStop(
        place_type="attraction",
        city=stop.city,
        planned_activity=stop.planned_activity or DRINK_ACTIVITIES.get(stop.kind),
        requested=stop.request_id is not None or stop.added_by == "user",
        restaurant_id=stop.restaurant_id,
        stay_minutes=None if stop.stay.source == "default" else stop.stay.minutes,
        **stop.model_dump(include=PLACE_FIELDS),
    )


def fixed_meal(meal: MealStop) -> FixedMeal:
    """고른 식당을 고정 식사로 만든다. 몇 시에 어느 장소 옆에서 먹을지는 동선 최적화가 식당 위치를 보고 정한다."""
    return FixedMeal(
        meal_type=meal.meal_type,
        place=restaurant_place(meal.restaurant),
        restaurant_id=meal.restaurant.restaurant_id,
        category=meal.restaurant.category,
        minutes=meal.stay.minutes if meal.stay.source == "user" else None,
    )


def build_daily_route_inputs_node(
    state: RouteStageState,
) -> DailyRouteInputsUpdate:
    itinerary = state["itinerary"]
    daily_route_inputs: list[DailyRouteInput] = []

    for trip_day in state["trip_days"]:
        # 지정하지 않은 일차는 이번 실행에서 계획하지 않는다
        if trip_day.day not in state["days"]:
            continue

        day = itinerary.days[trip_day.day - 1]
        visits = day.visits_with_excluded()
        start, end = day_anchors(itinerary, day.day)

        daily_route_inputs.append(
            DailyRouteInput(
                day=day.day,
                travel_date=trip_day.travel_date,
                pace=state["pace"],
                start_at=trip_day.start_at,
                end_by=trip_day.end_by,
                end_time_is_strict=day.day == len(itinerary.days),
                city_order=list(dict.fromkeys(stop.city for stop in visits if stop.city)),
                start=start,
                stops=[route_stop(stop) for stop in visits],
                end=end,
                meals=trip_day.meals,
                fixed_meals=[fixed_meal(meal) for meal in day.meals() if meal.chosen],
            )
        )

    return {
        "daily_route_inputs": daily_route_inputs,
    }
