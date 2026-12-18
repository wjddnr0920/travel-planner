"""B(동선 계획) 결과를 일정 문서에 옮기는 노드."""

from datetime import time

from backend.graphs.nodes.itinerary_update import update_itinerary_node
from backend.models.itinerary import ExcludedStop, Itinerary, MissedMeal
from backend.models.routes import (
    AssignedDailyPlan,
    AssignedMeal,
    ExcludedPlace,
    FailedDay,
    PlaceVisitDetails,
    RestaurantDetails,
    RouteOptimizationResult,
    UnallocatedMeal,
)
from tests.fakes import BASE_LAT, BASE_LNG, daily_input, itinerary_day, meal_stop, route_stop, visit_stop


def assigned_meal(
    meal_type: str, after_visit_count: int, start: time, restaurant_id: str | None, minutes: int = 90,
) -> AssignedMeal:
    restaurant = None if restaurant_id is None else RestaurantDetails(
        restaurant_id=restaurant_id, google_place_id=f"g-{restaurant_id}", name=f"식당 {restaurant_id}", category="라멘",
        latitude=BASE_LAT, longitude=BASE_LNG, address="주소",
    )
    return AssignedMeal(
        meal_type=meal_type, after_visit_count=after_visit_count, anchor_place_id="pid-a",
        estimated_start_time=start, duration_minutes=minutes, restaurant=restaurant,
    )


def make_plan(day: int, order: list[str], meals: list[AssignedMeal], **route_fields) -> AssignedDailyPlan:
    excluded = route_fields.get("excluded_places", [])
    place_ids = [*order, *(item.place_id for item in excluded)]
    return AssignedDailyPlan(
        daily_input=daily_input([route_stop(place_id) for place_id in place_ids], day=day),
        place_details={place_id: PlaceVisitDetails(stay_minutes=50, stay_reason="이유") for place_id in place_ids},
        optimized_route=RouteOptimizationResult(ordered_place_ids=order, reason="이유", **route_fields),
        meals=meals,
    )


def update(itinerary: Itinerary, plans: list[AssignedDailyPlan], failures: list[FailedDay] | None = None) -> Itinerary:
    return update_itinerary_node({
        "itinerary": itinerary, "assigned_daily_plans": plans, "failed_route_days": failures or [],
    })["itinerary"]


def test_planned_day_takes_ai_order_meals_and_stay_times():
    itinerary = Itinerary(days=[
        itinerary_day(
            1, visit_stop("pid-a"), visit_stop("pid-b", minutes=30, source="user"),
            # AI가 전에 배정한 식당은 새 배정으로 바뀐다
            meal_stop("lunch", "9", chosen=False), route_failure="지난번에 실패했어요",
        ),
        itinerary_day(2, visit_stop("pid-c")),
    ])
    plan = make_plan(
        1, ["pid-b", "pid-a"],
        [assigned_meal("lunch", 1, time(12, 20), "1"), assigned_meal("dinner", 2, time(18, 0), None)],
    )

    first, second = update(itinerary, [plan]).days

    visit_b, lunch, visit_a, dinner = first.stops
    # AI가 정한 순서로 놓되 칸 ID는 그대로 두고, 손대지 않은 시간만 AI가 조사한 시간으로 바꾼다
    assert [(stop.id, stop.stay.minutes, stop.stay.source) for stop in (visit_b, visit_a)] == [
        ("stop-pid-b", 30, "user"), ("stop-pid-a", 50, "ai"),
    ]
    assert (lunch.meal_type, lunch.restaurant.restaurant_id, lunch.restaurant.category, lunch.planned_start, lunch.chosen) == (
        "lunch", "1", "라멘", "12:20", False,
    )
    assert (lunch.stay.minutes, lunch.stay.source) == (90, "ai")
    # 맞는 식당을 찾지 못한 식사도 시각과 함께 남긴다
    assert (dinner.meal_type, dinner.restaurant, dinner.planned_start) == ("dinner", None, "18:00")
    assert (first.ai_routed, first.route_failure) == (True, None)
    # 계획하지 않은 날은 그대로다
    assert second == itinerary.days[1]


def test_chosen_restaurant_keeps_its_stop_and_edited_minutes():
    lunch = meal_stop("lunch", "1", minutes=40, source="user")
    dinner = meal_stop("dinner", None, "pid-map")
    itinerary = Itinerary(days=[itinerary_day(1, lunch, visit_stop("pid-a"), dinner)])
    plan = make_plan(1, ["pid-a"], [
        assigned_meal("lunch", 1, time(12, 0), "1", minutes=40), assigned_meal("dinner", 1, time(17, 30), "2", minutes=90),
    ])

    stops = update(itinerary, [plan]).days[0].stops

    # 고른 식당과 칸은 그대로 두고 자리와 시각만 바꾼다. 식사 시간은 직접 고친 것만 지킨다
    assert [stop.id for stop in stops] == ["stop-pid-a", lunch.id, dinner.id]
    assert [(stop.restaurant, stop.chosen, stop.planned_start) for stop in stops[1:]] == [
        (lunch.restaurant, True, "12:00"), (dinner.restaurant, True, "17:30"),
    ]
    assert [(stop.stay.minutes, stop.stay.source) for stop in stops[1:]] == [(40, "user"), (90, "ai")]


def test_excluded_places_and_missed_meals_are_kept_with_reason():
    # 전에 뺐던 pid-old는 이번에 들어가고, pid-b가 빠진다
    old = ExcludedStop(place=visit_stop("pid-old"), reason="지난 이유")
    itinerary = Itinerary(days=[itinerary_day(1, visit_stop("pid-a"), visit_stop("pid-b"), excluded=[old])])
    plan = make_plan(
        1, ["pid-old", "pid-a"], [],
        excluded_places=[ExcludedPlace(place_id="pid-b", reason="공항 가는 시간이 부족해요")],
        unallocated_meals=[UnallocatedMeal(meal_type="dinner", reason="그날 시간이 없어요")],
    )

    day = update(itinerary, [plan]).days[0]

    assert [stop.place_id for stop in day.stops] == ["pid-old", "pid-a"]
    assert [(item.place.place_id, item.place.stay.minutes, item.reason) for item in day.excluded] == [
        ("pid-b", 50, "공항 가는 시간이 부족해요"),
    ]
    assert day.missed_meals == [MissedMeal(meal_type="dinner", reason="그날 시간이 없어요")]


def test_failed_day_keeps_its_order_and_records_reason():
    day = itinerary_day(1, visit_stop("pid-a"), meal_stop("lunch", "1"), ai_routed=True)

    failed = update(Itinerary(days=[day]), [], [FailedDay(day=1, reason="문제가 생겼어요.")]).days[0]

    assert failed == day.model_copy(update={"route_failure": "문제가 생겼어요."})
