"""일정 문서의 숙소·공항·들를 곳·식당을 동선(B)과 시간표(C)가 쓰는 장소로 바꾼다."""

from backend.models.itinerary import Itinerary, MealRestaurant, VisitStop
from backend.models.routes import RoutePlace

# 장소에서 그대로 옮기는 칸
PLACE_FIELDS = {"place_name", "place_id", "latitude", "longitude", "address"}


def day_anchors(itinerary: Itinerary, day: int) -> tuple[RoutePlace, RoutePlace]:
    """그날의 출발지와 도착지. 첫날은 입국 공항에서 출발하고 마지막 날은 출국 공항에 도착하며, 나머지는 숙소다.

    숙소와 공항을 모두 정한 일정에만 쓴다(동선과 시간표를 만들기 전에 확인한다).
    """
    hotel = RoutePlace(place_type="hotel", **itinerary.hotel.model_dump())
    start = RoutePlace(place_type="airport", **itinerary.arrival_airport.model_dump()) if day == 1 else hotel
    end = RoutePlace(place_type="airport", **itinerary.departure_airport.model_dump()) if day == len(itinerary.days) else hotel
    return start, end


def visit_place(stop: VisitStop) -> RoutePlace:
    return RoutePlace(
        place_type="attraction",
        city=stop.city,
        planned_activity=stop.planned_activity or None,
        **stop.model_dump(include=PLACE_FIELDS),
    )


def restaurant_place(restaurant: MealRestaurant) -> RoutePlace:
    return RoutePlace(
        place_type="restaurant",
        place_name=restaurant.name,
        # DB restaurant_id가 아닌 Google Place ID
        place_id=restaurant.google_place_id,
        latitude=restaurant.latitude,
        longitude=restaurant.longitude,
        address=restaurant.address,
    )
