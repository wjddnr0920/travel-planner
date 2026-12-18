"""C(시간표) 단계의 영업시간 조회와 하루 입력 구성 노드.

일정 문서의 순서·머무는 시간·식사를 그대로 시간표 입력으로 옮긴다. 순서를 바꾸거나 식당을 고르지 않는다.
영업시간은 DB에 있는 식당·카페·바면 DB에서 읽고, 그 밖의 곳은 이 여행에서 처음 쓸 때 한 번만 Google에서 조회한다.
조회하지 못한 곳은 영업시간을 모르는 곳으로 두고 시간표를 만든다(다음에 만들 때 다시 조회한다).
"""

import logging

import requests
from langchain_core.runnables.config import ContextThreadPoolExecutor
from langgraph.runtime import Runtime

from backend.graphs.context import GraphContext
from backend.graphs.route_places import day_anchors, restaurant_place, visit_place
from backend.graphs.state import ScheduleStageState
from backend.models.itinerary import Itinerary, ItineraryDay, MealStop, VisitStop
from backend.models.routes import RoutePlace
from backend.models.schedule import RouteVisit, ScheduleDayInput, ScheduleSource, ScheduleSourceStop
from backend.models.trip_days import TripDay
from backend.services.opening_hours import google_opening_intervals
from backend.services.restaurant_candidates import load_restaurant_details
from backend.services.transit import straight_distance_km

logger = logging.getLogger(__name__)

# 한꺼번에 조회하는 장소 수
OPENING_HOURS_WORKERS = 8

# 여행 날짜 0시 기준 분 단위 영업 구간. 모르면 None
Intervals = list[tuple[int, int]] | None


def google_place_id(stop: VisitStop | MealStop) -> str | None:
    """Google에서 영업시간을 조회할 장소 ID. DB에 있는 곳(DB에서 읽는다)과 식당 없는 식사는 None이다."""
    if isinstance(stop, VisitStop):
        return stop.place_id if stop.restaurant_id is None else None
    if stop.restaurant is None or stop.restaurant.restaurant_id is not None:
        return None
    return stop.restaurant.google_place_id


def look_up_opening_hours_node(state: ScheduleStageState, runtime: Runtime[GraphContext]) -> dict:
    """계산하는 날에 들르는 곳 중 이 여행에서 아직 조회하지 않은 곳의 영업시간을 조회한다."""
    place_ids = {
        place_id
        for day in state["itinerary"].days
        if day.day in state["days"]
        for stop in day.stops
        if (place_id := google_place_id(stop)) is not None and place_id not in state["opening_hours"]
    }
    if not place_ids:
        return {}

    def look_up(place_id: str) -> dict | None:
        # 영업시간은 안내에만 쓰므로 조회하지 못해도 시간표는 만든다
        try:
            return runtime.context.services.places.get_regular_opening_hours(place_id)
        except requests.RequestException:
            logger.exception("[영업시간 조회 실패] %s", place_id)
            return None

    ordered = sorted(place_ids)
    with ContextThreadPoolExecutor(max_workers=OPENING_HOURS_WORKERS) as pool:
        found = dict(zip(ordered, pool.map(look_up, ordered), strict=True))
    return {"opening_hours": {place_id: hours for place_id, hours in found.items() if hours is not None}}


def build_schedule_visits(
    day: ItineraryDay,
    start: RoutePlace,
    end: RoutePlace,
    intervals_by_stop: dict[str, Intervals],
) -> list[RouteVisit]:
    """그날 출발지, 일정의 순서대로 놓은 들를 곳과 식사, 도착지.

    식사는 앞뒤의 들를 곳(없으면 출발지·도착지) 중 식당에서 가까운 곳을 기준 장소로 둔다.
    식당이 없는 식사는 앞 장소 주변에서 먹는 것으로 본다.
    """
    places = {stop.id: visit_place(stop) for stop in day.visits()}
    visits = [RouteVisit(place=start, activity_type="start")]

    for index, stop in enumerate(day.stops):
        if isinstance(stop, VisitStop):
            visits.append(
                RouteVisit(
                    place=places[stop.id],
                    activity_type="visit",
                    duration_minutes=stop.stay.minutes,
                    food_kind=stop.kind if stop.kind != "attraction" else None,
                    category=stop.category,
                    restaurant_id=stop.restaurant_id,
                    opening_intervals=intervals_by_stop[stop.id],
                )
            )
            continue

        before = next((places[item.id] for item in reversed(day.stops[:index]) if item.id in places), start)
        after = next((places[item.id] for item in day.stops[index + 1:] if item.id in places), end)
        restaurant = stop.restaurant
        place = before if restaurant is None else restaurant_place(restaurant)
        anchor = min((before, after), key=lambda near: straight_distance_km(near, place))
        visits.append(
            RouteVisit(
                place=place,
                activity_type="meal",
                duration_minutes=stop.stay.minutes,
                category=restaurant and restaurant.category,
                restaurant_id=restaurant and restaurant.restaurant_id,
                meal_type=stop.meal_type,
                anchor_place_id=anchor.place_id,
                opening_intervals=intervals_by_stop[stop.id],
            )
        )

    return [*visits, RouteVisit(place=end, activity_type="end")]


def build_schedule_inputs_node(state: ScheduleStageState, runtime: Runtime[GraphContext]) -> dict:
    """계산하는 날마다 시간표 입력을 만든다. 영업시간은 DB 식당·카페·바면 DB, 아니면 조회해 둔 값에서 그날 구간을 구한다."""
    itinerary = state["itinerary"]
    restaurants = runtime.context.services.restaurants
    day_inputs = []

    for trip_day in state["trip_days"]:
        if trip_day.day not in state["days"]:
            continue
        day = itinerary.days[trip_day.day - 1]
        restaurant_ids = {
            stop.id: stop.restaurant_id if isinstance(stop, VisitStop) else stop.restaurant and stop.restaurant.restaurant_id
            for stop in day.stops
        }
        details = load_restaurant_details(
            restaurants,
            restaurants.fetch_restaurants(sorted({found for found in restaurant_ids.values() if found}, key=int)),
            trip_day.travel_date,
        )

        def intervals(stop: VisitStop | MealStop) -> Intervals:
            if restaurant_id := restaurant_ids[stop.id]:
                return details[restaurant_id].opening_intervals if restaurant_id in details else None
            hours = state["opening_hours"].get(google_place_id(stop))
            return None if hours is None else google_opening_intervals(hours, trip_day.travel_date)

        start, end = day_anchors(itinerary, day.day)
        day_inputs.append(
            ScheduleDayInput(
                day=day.day,
                travel_date=trip_day.travel_date,
                start_at=trip_day.start_at,
                end_by=trip_day.end_by,
                end_time_is_strict=day.day == len(itinerary.days),
                move_only=trip_day.move_only,
                visits=build_schedule_visits(day, start, end, {stop.id: intervals(stop) for stop in day.stops}),
            )
        )

    return {"day_inputs": day_inputs}


def schedule_source(itinerary: Itinerary, trip_day: TripDay) -> ScheduleSource:
    """시간표를 정하는 그날 일정. 시간표를 만든 뒤 달라졌는지 비교한다.

    할 일 글이나 AI가 짐작한 식사 시각처럼 시간표가 달라지지 않는 것은 넣지 않는다. 숙소와 공항을 모두 정한 일정에만 쓴다.
    """
    day = itinerary.days[trip_day.day - 1]
    start, end = day_anchors(itinerary, day.day)
    return ScheduleSource(
        travel_date=trip_day.travel_date,
        start_at=trip_day.start_at,
        end_by=trip_day.end_by,
        start_place_id=start.place_id,
        end_place_id=end.place_id,
        stops=[
            ScheduleSourceStop(place_id=stop.place_id, meal_type=None, minutes=stop.stay.minutes)
            if isinstance(stop, VisitStop)
            else ScheduleSourceStop(
                place_id=stop.restaurant and stop.restaurant.google_place_id,
                meal_type=stop.meal_type,
                minutes=stop.stay.minutes,
            )
            for stop in day.stops
        ],
    )
