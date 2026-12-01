"""B(동선 계획) 단계의 일차별 입력 구성 노드.

도시·관광지·호텔·공항 정보를 하루 입력으로 묶는다. 첫날은 입국 후 공항 여유 시간 뒤 출발,
마지막 날은 출국 전 공항 도착 마감을 반영하며, 관광지가 없는 날짜도 포함한다.
"""

from datetime import datetime, timedelta

from backend.graphs.state import DailyRouteInputsUpdate, RouteStageState
from backend.models.routes import DailyRouteInput, RoutePlace
from backend.rules import DEPARTURE_AIRPORT_ARRIVAL_HOURS, ENTRY_AIRPORT_EXIT_HOURS


def build_daily_route_inputs_node(
    state: RouteStageState,
) -> DailyRouteInputsUpdate:
    entry_date = state["entry_date"]
    departure_date = state["departure_date"]
    total_days = (departure_date - entry_date).days + 1

    if total_days < 1:
        raise ValueError("출국일은 입국일보다 빠를 수 없습니다.")

    # 날짜별 권장 도시 방문 순서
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
        day: []
        for day in range(1, total_days + 1)
    }

    for place in state["google_maps_places"]:
        if place.day not in stops_by_day:
            raise ValueError(
                f"여행 기간을 벗어난 관광지 일차입니다: "
                f"{place.place_name}, {place.day}일차"
            )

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

    for day in range(1, total_days + 1):
        travel_date = entry_date + timedelta(days=day - 1)

        if day not in city_order_by_day:
            raise ValueError(
                f"{day}일차의 도시 계획이 없습니다."
            )

        start = arrival_airport if day == 1 else hotel
        end = departure_airport if day == total_days else hotel

        # time은 직접 시간 덧셈·뺄셈을 할 수 없으므로
        # 계산할 때만 날짜와 결합한다.
        start_dt = datetime.combine(
            travel_date,
            state["daily_start_time"],
        )
        end_dt = datetime.combine(
            travel_date,
            state["daily_end_time"],
        )

        if day == 1:
            start_dt = (
                datetime.combine(travel_date, state["entry_time"])
                + timedelta(hours=ENTRY_AIRPORT_EXIT_HOURS)
            )

        if day == total_days:
            end_dt = (
                datetime.combine(travel_date, state["departure_time"])
                - timedelta(hours=DEPARTURE_AIRPORT_ARRIVAL_HOURS)
            )

        # 날짜가 바뀐 값을 time으로 변환하면 날짜 정보가 유실되므로 확인
        if (
            start_dt.date() != travel_date
            or end_dt.date() != travel_date
        ):
            raise ValueError(
                f"{day}일차의 공항 여유 시간을 적용하면 날짜가 변경됩니다. "
                "현재 일차별 입력은 같은 날짜 안의 일정만 지원합니다."
            )

        if start_dt >= end_dt:
            raise ValueError(
                f"{day}일차에 활동 가능한 시간 범위가 없습니다."
            )

        start_at = start_dt.time()
        end_by = end_dt.time()

        daily_route_inputs.append(
            DailyRouteInput(
                day=day,
                travel_date=travel_date,
                pace=state["pace"],
                start_at=start_at,
                end_by=end_by,
                end_time_is_strict=(day == total_days),
                city_order=city_order_by_day[day],
                start=start.model_copy(deep=True),
                stops=stops_by_day[day],
                end=end.model_copy(deep=True),
            )
        )

    return {
        "daily_route_inputs": daily_route_inputs,
    }
