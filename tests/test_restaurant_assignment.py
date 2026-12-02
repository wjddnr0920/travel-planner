"""B(동선 계획) 단계의 여행 전체 음식점 배정."""

from datetime import date, time, timedelta

from backend.graphs.nodes import restaurant_assignment
from backend.graphs.nodes.restaurant_assignment import assign_trip_restaurants_node
from backend.models.routes import (
    AssignedDailyPlan,
    DailyPlanResult,
    MealPlan,
    PlaceVisitDetails,
    RestaurantCandidate,
    RestaurantDetails,
    RouteOptimizationResult,
)
from tests.fakes import BASE_LAT, BASE_LNG, daily_input, route_place


def details(restaurant_id: str, google_place_id: str | None = None, intervals=((600, 1320),)) -> RestaurantDetails:
    return RestaurantDetails(
        restaurant_id=restaurant_id,
        google_place_id=google_place_id or f"g-{restaurant_id}",
        name=f"식당 {restaurant_id}",
        latitude=BASE_LAT,
        longitude=BASE_LNG,
        address="주소",
        opening_intervals=list(intervals),
    )


def candidate(restaurant_id: str, distance_m: float) -> RestaurantCandidate:
    return RestaurantCandidate(restaurant_id=restaurant_id, distance_m=distance_m)


def meal(meal_type: str, start: time, day: int = 1) -> MealPlan:
    return MealPlan(
        meal_type=meal_type, after_visit_count=1, anchor_place_id=f"pid-stop-{day}",
        estimated_start_time=start, duration_minutes=60,
    )


def make_plan(day: int, meals: list[MealPlan], candidates: list, restaurant_details: dict) -> DailyPlanResult:
    stop = route_place(f"pid-stop-{day}")
    return DailyPlanResult(
        daily_input=daily_input([stop], day=day, travel_date=date(2027, 1, 14) + timedelta(days=day)),
        place_details={stop.place_id: PlaceVisitDetails(stay_minutes=60, stay_reason="이유")},
        restaurant_candidates={stop.place_id: candidates},
        restaurant_details=restaurant_details,
        optimized_route=RouteOptimizationResult(
            ordered_place_ids=[stop.place_id], meal_plans=meals, reason="이유",
        ),
    )


def assign(*plans: DailyPlanResult, kept: list[AssignedDailyPlan] | None = None):
    # kept: 다시 계산하지 않는 날의 배정 결과
    return assign_trip_restaurants_node(
        {"daily_plans": list(plans), "kept_assigned_plans": kept or []}
    )["assigned_daily_plans"]


def test_spreads_restaurants_across_meals_and_keeps_alternatives():
    plan = make_plan(
        1,
        [meal("lunch", time(12, 0)), meal("dinner", time(18, 0))],
        [candidate("1", 100), candidate("2", 200)],
        {"1": details("1"), "2": details("2")},
    )

    selected_meals = assign(plan)[0].selected_meals

    # 사용 횟수가 적은 식당을 고르므로 두 식사가 서로 다른 식당을 쓴다
    assert sorted(item.restaurant_id for item in selected_meals) == ["1", "2"]
    assert [len(item.alternatives) for item in selected_meals] == [1, 1]


def test_assigns_scarce_slot_first():
    # 2일차 점심은 1번 식당만 가능(2번은 저녁 영업)하므로 먼저 배정되고, 1일차는 남은 2번을 쓴다
    first_day = make_plan(
        1, [meal("lunch", time(12, 0), day=1)],
        [candidate("1", 100), candidate("2", 200)],
        {"1": details("1"), "2": details("2")},
    )
    second_day = make_plan(
        2, [meal("lunch", time(12, 0), day=2)],
        [candidate("1", 100), candidate("2", 200)],
        {"1": details("1"), "2": details("2", intervals=((1020, 1320),))},
    )

    first, second = assign(first_day, second_day)

    assert first.selected_meals[0].restaurant_id == "2"
    assert second.selected_meals[0].restaurant_id == "1"


def test_merges_rows_with_same_google_place_and_keeps_nearest():
    plan = make_plan(
        1, [meal("lunch", time(12, 0))],
        [candidate("1", 300), candidate("9", 100)],
        {"1": details("1", "g-same"), "9": details("9", "g-same")},
    )

    selected = assign(plan)[0].selected_meals[0]

    assert selected.restaurant_id == "9"
    assert selected.alternatives == []


def test_keeps_meal_without_restaurant_when_no_candidate_is_open():
    # 17:00~22:00 영업이라 점심(12:00~13:00)에는 후보가 없고 저녁(18:00~19:00)에는 있다
    plan = make_plan(
        1, [meal("lunch", time(12, 0)), meal("dinner", time(18, 0))],
        [candidate("1", 100)],
        {"1": details("1", intervals=((1020, 1320),))},
    )

    lunch, dinner = assign(plan)[0].selected_meals

    # 점심은 실패하지 않고 식당 없이 식사 슬롯만 남는다(추천 식당 없음)
    assert (lunch.meal_type, lunch.restaurant_id, lunch.selected, lunch.alternatives) == ("lunch", None, None, [])
    assert (dinner.meal_type, dinner.restaurant_id) == ("dinner", "1")


def test_same_seed_gives_same_assignment(monkeypatch):
    monkeypatch.setattr(restaurant_assignment, "RESTAURANT_ASSIGNMENT_SEED", 3)
    restaurant_ids = [str(number) for number in range(1, 6)]

    def plan():
        return make_plan(
            1, [meal("lunch", time(12, 0))],
            [candidate(item, 100 * int(item)) for item in restaurant_ids],
            {item: details(item) for item in restaurant_ids},
        )

    assert assign(plan())[0].selected_meals[0].restaurant_id == assign(plan())[0].selected_meals[0].restaurant_id


def test_counts_restaurants_of_kept_days():
    # 다시 계산하지 않는 1일차가 1·2번 식당을 쓰므로, 2일차 점심은 아직 쓰지 않은 3번을 고른다
    restaurants = {item: details(item) for item in ("1", "2", "3")}
    kept = assign(make_plan(
        1, [meal("lunch", time(12, 0), day=1), meal("dinner", time(18, 0), day=1)],
        [candidate("1", 100), candidate("2", 200)],
        restaurants,
    ))
    second_day = make_plan(
        2, [meal("lunch", time(12, 0), day=2)],
        [candidate("1", 100), candidate("2", 200), candidate("3", 300)],
        restaurants,
    )

    assigned = assign(second_day, kept=kept)

    assert sorted(item.restaurant_id for item in kept[0].selected_meals) == ["1", "2"]
    # 결과에는 이번에 배정한 2일차만 담긴다
    assert [plan.daily_input.day for plan in assigned] == [2]
    assert assigned[0].selected_meals[0].restaurant_id == "3"
