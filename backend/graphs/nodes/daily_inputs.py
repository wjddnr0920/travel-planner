"""B(동선 계획) 단계의 일차별 입력 구성 노드.

도시·관광지·호텔·공항 정보를 하루 입력으로 묶는다. 날짜별 활동 가능 시간과 이동만 하는 날은
여행 입력의 판정(`build_trip_days`)을 그대로 쓰고, 관광지가 없는 날짜도 포함한다.
이동만 하는 날은 관광지 없이 1일차는 공항→숙소, 마지막 날은 숙소→공항만 둔다.
날짜를 지정한 실행이면 지정한 일차의 입력만 만든다.
"""

from backend.graphs.state import DailyRouteInputsUpdate, RouteStageState
from backend.models.routes import DailyRouteInput, RoutePlace
from backend.models.trip_days import build_trip_days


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

    # 날짜별 권장 도시 방문 순서. 이동만 하는 날은 도시 계획이 없다
    city_order_by_day = {
        plan.day: list(plan.cities)
        for plan in state["day_city_plans"]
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

    # 관광지가 없는 날짜도 포함
    stops_by_day: dict[int, list[RoutePlace]] = {
        trip_day.day: []
        for trip_day in trip_days
    }

    for place in state["google_maps_places"]:
        # 활동은 장소 레코드에 함께 있으므로 별도 조회 없이 변환
        stops_by_day[place.day].append(
            RoutePlace(
                place_type="attraction",
                **place.model_dump(
                    exclude={"day", "search_name"}
                ),
            )
        )

    daily_route_inputs: list[DailyRouteInput] = []

    for trip_day in trip_days:
        day = trip_day.day

        # 지정하지 않은 일차는 이번 실행에서 계획하지 않는다
        if day not in state["days"]:
            continue

        start = arrival_airport if day == 1 else hotel
        end = departure_airport if day == total_days else hotel

        daily_route_inputs.append(
            DailyRouteInput(
                day=day,
                travel_date=trip_day.travel_date,
                pace=state["pace"],
                start_at=trip_day.start_at,
                end_by=trip_day.end_by,
                end_time_is_strict=(day == total_days),
                move_only=trip_day.move_only,
                city_order=(
                    []
                    if trip_day.move_only
                    else city_order_by_day[day]
                ),
                start=start.model_copy(deep=True),
                stops=stops_by_day[day],
                end=end.model_copy(deep=True),
            )
        )

    return {
        "daily_route_inputs": daily_route_inputs,
    }
