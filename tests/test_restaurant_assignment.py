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
    RestaurantOption,
    RouteOptimizationResult,
    SelectedMeal,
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


def assign(
    *plans: DailyPlanResult,
    kept: list[AssignedDailyPlan] | None = None,
    replaced: list[AssignedDailyPlan] | None = None,
):
    # kept: 다시 계산하지 않는 날의 배정 결과, replaced: 다시 계산하는 날의 예전 배정 결과
    return assign_trip_restaurants_node(
        {"daily_plans": list(plans), "kept_assigned_plans": kept or [], "replaced_assigned_plans": replaced or []}
    )["assigned_daily_plans"]


def pinned_plan(day: int, meal_type: str, restaurant: RestaurantDetails) -> AssignedDailyPlan:
    # 사용자가 그 식사에 식당을 고른(고정한) 예전 배정 결과
    previous = make_plan(day, [meal(meal_type, time(12, 0), day=day)], [], {})
    return AssignedDailyPlan(
        daily_input=previous.daily_input,
        place_details=previous.place_details,
        optimized_route=previous.optimized_route,
        selected_meals=[
            SelectedMeal(
                **previous.optimized_route.meal_plans[0].model_dump(),
                restaurant_id=restaurant.restaurant_id,
                selected=RestaurantOption(restaurant=restaurant, distance_m=100),
                pinned=True,
            ),
        ],
    )


def test_spreads_restaurants_across_meals():
    plan = make_plan(
        1,
        [meal("lunch", time(12, 0)), meal("dinner", time(18, 0))],
        [candidate("1", 100), candidate("2", 200)],
        {"1": details("1"), "2": details("2")},
    )

    selected_meals = assign(plan)[0].selected_meals

    # 사용 횟수가 적은 식당을 고르므로 두 식사가 서로 다른 식당을 쓴다
    assert sorted(item.restaurant_id for item in selected_meals) == ["1", "2"]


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

    lunch = assign(plan)[0].selected_meals[0]

    # 후보는 처음 찾은 반경(2,000m) 안에서 영업하는 2·3번뿐이고, 그중에서 고른다
    assert set(restaurant_assignment.find_eligible(plan, plan.optimized_route.meal_plans[0])) == {"g-2", "g-3"}
    assert lunch.restaurant_id in ("2", "3")


def test_keeps_meal_without_restaurant_when_no_candidate_is_open():
    # 17:00~22:00 영업이라 점심(12:00~13:00)에는 후보가 없고 저녁(18:00~19:00)에는 있다
    plan = make_plan(
        1, [meal("lunch", time(12, 0)), meal("dinner", time(18, 0))],
        [candidate("1", 100)],
        {"1": details("1", intervals=((1020, 1320),))},
    )

    lunch, dinner = assign(plan)[0].selected_meals

    # 점심은 실패하지 않고 식당 없이 식사 슬롯만 남는다(추천 식당 없음)
    assert (lunch.meal_type, lunch.restaurant_id, lunch.selected) == ("lunch", None, None)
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


def lunch_and_dinner_plan(restaurants: dict[str, RestaurantDetails]) -> DailyPlanResult:
    # 다시 계산한 1일차: 기준 장소 주변 1~3번 식당
    return make_plan(
        1, [meal("lunch", time(12, 0)), meal("dinner", time(18, 0))],
        [candidate("1", 100), candidate("2", 200), candidate("3", 300)],
        restaurants,
    )


def test_keeps_pinned_restaurant_first_and_counts_it():
    restaurants = {item: details(item) for item in ("1", "2", "3")}

    lunch, dinner = assign(
        lunch_and_dinner_plan(restaurants), replaced=[pinned_plan(1, "lunch", details("3"))]
    )[0].selected_meals

    # 고른 3번은 새 기준 장소 후보의 거리와 그날 영업 구간으로 그대로 둔다
    assert (lunch.restaurant_id, lunch.pinned, lunch.selected.distance_m) == ("3", True, 300)
    assert lunch.released_pin_note is None
    # 3번을 이미 쓴 것으로 세어 저녁에는 다른 식당을 고른다
    assert dinner.restaurant_id in ("1", "2")
    assert dinner.pinned is False


def test_keeps_pinned_restaurant_with_unknown_hours():
    restaurants = {item: details(item) for item in ("1", "2", "3")}
    restaurants["3"] = restaurants["3"].model_copy(update={"opening_intervals": None})

    lunch = assign(lunch_and_dinner_plan(restaurants), replaced=[pinned_plan(1, "lunch", details("3"))])[0].selected_meals[0]

    # 영업시간 미확인은 사용자가 경고를 보고 고른 것이므로 지킨다
    assert (lunch.restaurant_id, lunch.pinned) == ("3", True)


def test_releases_pinned_restaurant_closed_at_new_meal_time():
    # 3번이 그날 저녁에만 영업해 새 점심 시간에는 쓸 수 없다
    restaurants = {**{item: details(item) for item in ("1", "2")}, "3": details("3", intervals=((1020, 1320),))}

    lunch = assign(lunch_and_dinner_plan(restaurants), replaced=[pinned_plan(1, "lunch", details("3"))])[0].selected_meals[0]

    assert lunch.restaurant_id in ("1", "2")
    assert lunch.pinned is False
    assert lunch.released_pin_note == "고른 식당(식당 3)을 유지하지 못했어요: 새 점심 시간에 영업하지 않아요"


def test_releases_pinned_restaurant_missing_around_new_anchor():
    restaurants = {item: details(item) for item in ("1", "2", "3")}

    # 고른 9번이 새 기준 장소 3,000m 안의 후보에 없다
    lunch = assign(lunch_and_dinner_plan(restaurants), replaced=[pinned_plan(1, "lunch", details("9"))])[0].selected_meals[0]

    assert lunch.restaurant_id in ("1", "2", "3")
    assert lunch.released_pin_note == "고른 식당(식당 9)을 유지하지 못했어요: 새 기준 장소에서 3,000m 안에 없어요"


def custom_restaurant(latitude: float) -> RestaurantDetails:
    # 지도에서 직접 지정한 식당(DB ID와 영업시간 없음)
    return RestaurantDetails(
        restaurant_id=None, google_place_id="pid-custom", name="직접 고른 식당",
        latitude=latitude, longitude=BASE_LNG, address="주소",
    )


def test_keeps_custom_restaurant_within_3000m_and_releases_farther():
    restaurants = {item: details(item) for item in ("1", "2", "3")}

    # 기준 장소에서 북쪽으로 위도 0.02도(약 2,220m)와 0.03도(약 3,330m)
    near = assign(
        lunch_and_dinner_plan(restaurants), replaced=[pinned_plan(1, "lunch", custom_restaurant(BASE_LAT + 0.02))]
    )[0].selected_meals[0]
    far = assign(
        lunch_and_dinner_plan(restaurants), replaced=[pinned_plan(1, "lunch", custom_restaurant(BASE_LAT + 0.03))]
    )[0].selected_meals[0]

    assert (near.restaurant_id, near.selected.restaurant.google_place_id, near.pinned) == (None, "pid-custom", True)
    assert 2200 < near.selected.distance_m < 2250
    assert far.restaurant_id in ("1", "2", "3")
    assert far.released_pin_note == "고른 식당(직접 고른 식당)을 유지하지 못했어요: 새 기준 장소에서 3,000m 안에 없어요"


def test_fixed_meal_keeps_chosen_restaurant_and_counts_usage():
    # 직접 일정의 고정 끼니(점심 식당 1)는 그대로 두고, 같은 식당은 사용 횟수에 넣어 저녁은 다른 식당을 고른다
    lunch = meal("lunch", time(12, 0)).model_copy(update={"fixed_place_id": "g-1"})
    plan = make_plan(1, [lunch, meal("dinner", time(18, 0))], [candidate("1", 100), candidate("2", 300)], {
        "1": details("1"), "2": details("2"),
    }).model_copy(update={"fixed_restaurants": {"g-1": details("1")}})

    lunch_meal, dinner_meal = assign(plan)[0].selected_meals

    assert (lunch_meal.restaurant_id, lunch_meal.pinned, lunch_meal.fixed_place_id) == ("1", True, "g-1")
    assert (dinner_meal.restaurant_id, dinner_meal.pinned) == ("2", False)


def test_fixed_meal_wins_over_meal_changed_on_route_page():
    # 다시 계산하는 날에 동선 화면에서 바꾼 점심 식당(3번)이 있어도, 고정 끼니(장소 페이지의 식당 1)가 먼저다
    lunch = meal("lunch", time(12, 0)).model_copy(update={"fixed_place_id": "g-1"})
    plan = make_plan(1, [lunch], [candidate("1", 100)], {"1": details("1")}).model_copy(
        update={"fixed_restaurants": {"g-1": details("1")}},
    )

    assigned = assign(plan, replaced=[pinned_plan(1, "lunch", details("3"))])[0].selected_meals[0]

    assert (assigned.restaurant_id, assigned.released_pin_note) == ("1", None)
