"""B(동선 계획) 단계의 여행 전체 음식점 배정."""

from datetime import date, time, timedelta

from backend.graphs.nodes import restaurant_assignment
from backend.graphs.nodes.restaurant_assignment import assign_trip_restaurants_node
from backend.models.itinerary import Itinerary, ItineraryDay
from backend.models.routes import (
    DailyPlanResult,
    MealPlan,
    PlaceVisitDetails,
    RestaurantCandidate,
    RestaurantDetails,
    RouteOptimizationResult,
)
from tests.fakes import BASE_LAT, BASE_LNG, daily_input, itinerary_day, meal_stop, route_stop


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
    stop = route_stop(f"pid-stop-{day}")
    return DailyPlanResult(
        daily_input=daily_input([stop], day=day, travel_date=date(2027, 1, 14) + timedelta(days=day)),
        place_details={stop.place_id: PlaceVisitDetails(stay_minutes=60, stay_reason="이유")},
        restaurant_candidates={stop.place_id: candidates},
        restaurant_details=restaurant_details,
        optimized_route=RouteOptimizationResult(
            ordered_place_ids=[stop.place_id], meal_plans=meals, reason="이유",
        ),
    )


def assign(*plans: DailyPlanResult, other_days: list[ItineraryDay] | None = None) -> list[list[tuple[str, str | None]]]:
    # 계획한 날마다 끼니와 배정한 식당 ID. other_days는 이번에 계획하지 않는 날의 일정이다
    assigned = assign_trip_restaurants_node({
        "daily_plans": list(plans),
        "days": [plan.daily_input.day for plan in plans],
        "itinerary": Itinerary(days=[*(itinerary_day(plan.daily_input.day) for plan in plans), *(other_days or [])]),
    })["assigned_daily_plans"]
    assert [plan.daily_input.day for plan in assigned] == sorted(plan.daily_input.day for plan in plans)
    return [
        [(item.meal_type, item.restaurant and item.restaurant.restaurant_id) for item in plan.meals]
        for plan in assigned
    ]


def test_spreads_restaurants_across_meals():
    plan = make_plan(
        1,
        [meal("lunch", time(12, 0)), meal("dinner", time(18, 0))],
        [candidate("1", 100), candidate("2", 200)],
        {"1": details("1"), "2": details("2")},
    )

    # 사용 횟수가 적은 식당을 고르므로 두 식사가 서로 다른 식당을 쓴다
    assert sorted(restaurant_id for _, restaurant_id in assign(plan)[0]) == ["1", "2"]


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

    assert assign(first_day, second_day) == [[("lunch", "2")], [("lunch", "1")]]


def test_widens_radius_when_no_restaurant_is_open_nearby():
    # 1,000m 안의 1번은 저녁에만 영업하므로 2,000m까지 넓혀 2·3번에서 고르고, 2,500m의 4번은 쓰지 않는다
    plan = make_plan(
        1, [meal("lunch", time(12, 0))],
        [candidate("1", 800), candidate("2", 1500), candidate("3", 1800), candidate("4", 2500)],
        {
            "1": details("1", intervals=((1020, 1320),)),
            "2": details("2"),
            "3": details("3"),
            "4": details("4"),
        },
    )

    # 후보는 처음 찾은 반경(2,000m) 안에서 영업하는 2·3번뿐이고, 그중에서 고른다
    assert set(restaurant_assignment.find_eligible(plan, plan.optimized_route.meal_plans[0])) == {"g-2", "g-3"}
    assert assign(plan)[0][0][1] in ("2", "3")


def test_keeps_meal_without_restaurant_when_no_candidate_is_open():
    # 17:00~22:00 영업이라 점심(12:00~13:00)에는 후보가 없고 저녁(18:00~19:00)에는 있다
    plan = make_plan(
        1, [meal("lunch", time(12, 0)), meal("dinner", time(18, 0))],
        [candidate("1", 100)],
        {"1": details("1", intervals=((1020, 1320),))},
    )

    # 점심은 실패하지 않고 식당 없이 식사 슬롯만 남는다(추천 식당 없음)
    assert assign(plan) == [[("lunch", None), ("dinner", "1")]]


def test_same_seed_gives_same_assignment(monkeypatch):
    monkeypatch.setattr(restaurant_assignment, "RESTAURANT_ASSIGNMENT_SEED", 3)
    restaurant_ids = [str(number) for number in range(1, 6)]

    def plan():
        return make_plan(
            1, [meal("lunch", time(12, 0))],
            [candidate(item, 100 * int(item)) for item in restaurant_ids],
            {item: details(item) for item in restaurant_ids},
        )

    assert assign(plan()) == assign(plan())


def test_counts_restaurants_of_days_not_planned():
    # 이번에 계획하지 않는 1일차가 1·2번 식당을 쓰므로, 2일차 점심은 아직 쓰지 않은 3번을 고른다
    restaurants = {item: details(item) for item in ("1", "2", "3")}
    second_day = make_plan(
        2, [meal("lunch", time(12, 0), day=2)],
        [candidate("1", 100), candidate("2", 200), candidate("3", 300)],
        restaurants,
    )
    first_day = itinerary_day(1, meal_stop("lunch", "1"), meal_stop("dinner", "2"))

    # 결과에는 이번에 배정한 2일차만 담긴다
    assert assign(second_day, other_days=[first_day]) == [[("lunch", "3")]]


def test_replaced_day_does_not_count_its_old_restaurants(monkeypatch):
    # 다시 계획하는 날에 전에 배정한 식당은 쓴 것으로 세지 않아, 1번 하나뿐이어도 다시 쓸 수 있다
    plan = make_plan(1, [meal("lunch", time(12, 0))], [candidate("1", 100), candidate("2", 200)], {
        "1": details("1"), "2": details("2"),
    })
    choices = []
    monkeypatch.setattr(
        restaurant_assignment.random, "Random", lambda seed: type("First", (), {"choice": lambda _, ids: choices.append(ids) or ids[0]})(),
    )
    state = {
        "daily_plans": [plan], "days": [1],
        "itinerary": Itinerary(days=[itinerary_day(1, meal_stop("lunch", "1", chosen=False))]),
    }

    assign_trip_restaurants_node(state)

    assert choices == [["g-1", "g-2"]]


def test_fixed_meal_keeps_chosen_restaurant_and_counts_usage():
    # 고른 식당(점심 1번)은 그대로 두고, 같은 식당은 사용 횟수에 넣어 저녁은 다른 식당을 고른다
    lunch = meal("lunch", time(12, 0)).model_copy(update={"fixed_place_id": "g-1"})
    plan = make_plan(1, [lunch, meal("dinner", time(18, 0))], [candidate("1", 100), candidate("2", 300)], {
        "1": details("1"), "2": details("2"),
    }).model_copy(update={"fixed_restaurants": {"g-1": details("1")}})

    assert assign(plan) == [[("lunch", "1"), ("dinner", "2")]]
