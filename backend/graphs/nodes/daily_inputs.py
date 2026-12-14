"""B(동선 계획) 단계의 일차별 입력 구성 노드.

장소 문서의 일차별 장소와 숙소·공항을 하루 입력으로 묶는다. 날짜별 활동 가능 시간과 이동만 하는 날은
여행 입력의 판정(`build_trip_days`)을 그대로 쓰고, 관광지가 없는 날짜도 포함한다.
권장 도시 방문 순서는 그날 관광지들의 도시를 순서대로 모은 것이다(도시가 없는 관광지는 건너뛴다).
이동만 하는 날은 관광지 없이 1일차는 공항→숙소, 마지막 날은 숙소→공항만 둔다.
관광지와 카페·바는 방문할 곳으로(직접 일정은 모두 요청 장소로 다룬다), 장소에 고른 식당은 고정 끼니로 넘긴다.
날짜를 지정한 실행이면 지정한 일차의 입력만 만든다.
"""

from backend.graphs.state import DailyRouteInputsUpdate, RouteStageState
from backend.models.places import TripPlace
from backend.models.routes import DailyRouteInput, FixedMeal, RoutePlace
from backend.models.trip_days import build_trip_days


def fixed_meal(restaurant: TripPlace) -> FixedMeal:
    """장소에 고른 식당을 고정 끼니로 만든다. 언제, 어느 장소 옆에서 먹을지는 동선 최적화가 식당 위치를 보고 정한다."""
    return FixedMeal(
        place=RoutePlace(
            place_type="restaurant",
            **restaurant.model_dump(include={"place_name", "place_id", "latitude", "longitude", "address"}),
        ),
        restaurant_id=restaurant.restaurant_id,
        category=restaurant.category,
    )


def build_daily_route_inputs_node(
    state: RouteStageState,
) -> DailyRouteInputsUpdate:
    trip_days = build_trip_days(
        state["entry_date"],
        state["entry_time"],
        state["departure_date"],
        state["departure_time"],
        state["daily_start_time"],
        state["daily_end_time"],
    )
    total_days = len(trip_days)

    # 장소 문서에는 이동만 하는 날을 포함한 모든 일차가 들어 있다
    day_places_by_day = {
        day_places.day: day_places
        for day_places in state["day_places"]
    }

    # 호텔·공항을 동선 입력용 장소로 변환
    hotel = RoutePlace(
        place_type="hotel",
        **state["hotel_info"].model_dump(),
    )
    arrival_airport = RoutePlace(
        place_type="airport",
        **state["arrival_airport_info"].model_dump(),
    )
    departure_airport = RoutePlace(
        place_type="airport",
        **state["departure_airport_info"].model_dump(),
    )

    daily_route_inputs: list[DailyRouteInput] = []

    for trip_day in trip_days:
        day = trip_day.day

        # 지정하지 않은 일차는 이번 실행에서 계획하지 않는다
        if day not in state["days"]:
            continue

        day_places = day_places_by_day[day]
        start = arrival_airport if day == 1 else hotel
        end = departure_airport if day == total_days else hotel

        # 방문할 곳: 관광지와 카페·바(관광지처럼 머무는 시간을 잡는다). 활동·도시·요청 장소 번호는 장소 레코드에 함께 있다
        stops = [
            RoutePlace(place_type="attraction", **place.model_dump())
            for place in day_places.places
            if place.kind != "restaurant"
        ]

        daily_route_inputs.append(
            DailyRouteInput(
                day=day,
                travel_date=trip_day.travel_date,
                pace=state["pace"],
                start_at=trip_day.start_at,
                end_by=trip_day.end_by,
                end_time_is_strict=(day == total_days),
                move_only=trip_day.move_only,
                city_order=day_places.cities(),
                start=start.model_copy(deep=True),
                stops=stops,
                end=end.model_copy(deep=True),
                user_chosen_stops=state["manual"],
                fixed_meals=[fixed_meal(place) for place in day_places.places if place.kind == "restaurant"],
            )
        )

    return {
        "daily_route_inputs": daily_route_inputs,
    }
