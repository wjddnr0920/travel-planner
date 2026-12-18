"""예전 여행을 일정 문서로 바꾸는 스크립트. 모든 DB에서 바꾸고 나면 예전 칸과 함께 지운다.

장소 문서(trips.places)와 동선 결과(trips.routes)를 일정 문서(trips.itinerary) 하나로 합치고 시간표를 새 모양으로 바꾼다.
순서·식당·머무는 시간과 시간표의 시각은 그대로다. 예전 칸은 그대로 두고 바꾸기 전 시간표는 old_schedule에 남긴다.

- 동선이 있는 날은 동선의 순서와 식당을 쓰고, 동선을 만든 뒤 장소만 고친 것은 장소 문서를 따른다(새로 넣은 곳은 그날 맨 뒤)
- 동선이 없는 날은 장소 문서의 순서 그대로다. 식당은 첫 번째를 점심, 두 번째를 저녁으로 둔다
- 직접 일정의 입출국 시각·페이스(ai_settings)는 여행 입력으로 꺼내고, 하루 끝은 예전처럼 23:59로 둔다

이미 바꾼 여행은 건너뛰어 여러 번 실행해도 된다. 하루 식당이 끼니보다 많은 여행처럼 그대로 옮길 수 없는 여행은 바꾸지 않고 알린다.
저장소 루트에서 `uv run python -m backend.jobs.convert_trips`로 실행한다. `--dry-run`을 붙이면 저장하지 않고 결과만 알린다.
"""

import json
import logging
import sys
from typing import Any
from uuid import uuid4

from sqlalchemy import text

from backend.config import get_settings
from backend.models.itinerary import (
    ExcludedStop,
    Itinerary,
    ItineraryDay,
    ItineraryStop,
    MealRestaurant,
    MealStop,
    MissedMeal,
    StopStay,
    VisitStop,
)
from backend.models.schedule import DailyRouteResult
from backend.models.trip_days import MealType
from backend.models.trip_input import TripSettings
from backend.repositories.db import create_db_engine
from backend.rules import DEFAULT_STAY_MINUTES

logger = logging.getLogger("convert_trips")

MEAL_TYPES: list[MealType] = ["lunch", "dinner"]
PLACE_KEYS = ("place_id", "place_name", "latitude", "longitude", "address")
# 예전 문서가 카페·바에 채우던 활동
DRINK_KINDS = {"카페·디저트": "cafe", "술 한잔": "bar"}


class CannotConvert(Exception):
    """그대로 옮길 수 없는 여행. 이유를 담는다."""


def visit_stop(place: dict, mode: str, stay_minutes: dict[str, int]) -> VisitStop:
    """장소 문서의 관광지·카페·바. stay_minutes는 동선을 만들며 조사한 시간(장소 ID별)이고, 없으면 기본값으로 둔다."""
    kind = place.get("kind", "attraction")
    minutes = stay_minutes.get(place["place_id"])
    # AI가 고른 관광지에는 늘 도시가 있고, 직접 넣은 곳에는 없다
    by_ai = mode == "ai" and kind == "attraction" and place.get("city") is not None
    return VisitStop(
        id=uuid4().hex,
        kind=kind,
        city=place.get("city"),
        # 카페·바의 활동은 종류로 정해지므로 옮기지 않는다
        planned_activity=place["planned_activity"] if kind == "attraction" else "",
        request_id=place.get("request_id"),
        restaurant_id=place.get("restaurant_id"),
        category=place.get("category"),
        added_by="ai" if by_ai else "user",
        stay=StopStay(minutes=minutes or DEFAULT_STAY_MINUTES, source="ai" if minutes else "default"),
        **{key: place[key] for key in PLACE_KEYS},
    )


def chosen_meal(place: dict, meal_type: MealType) -> MealStop:
    """장소 문서에 넣은 식당을 그 끼니의 식사로 바꾼다."""
    return MealStop(
        id=uuid4().hex,
        kind="meal",
        meal_type=meal_type,
        restaurant=MealRestaurant(
            restaurant_id=place.get("restaurant_id"),
            google_place_id=place["place_id"],
            name=place["place_name"],
            category=place.get("category"),
            **{key: place[key] for key in ("latitude", "longitude", "address")},
        ),
        planned_start=None,
        chosen=True,
        stay=StopStay(minutes=DEFAULT_STAY_MINUTES, source="default"),
    )


def planned_meal(meal: dict) -> MealStop:
    """동선의 식사를 그대로 옮긴다."""
    restaurant = meal["selected"] and meal["selected"]["restaurant"]
    return MealStop(
        id=uuid4().hex,
        kind="meal",
        meal_type=meal["meal_type"],
        restaurant=restaurant and MealRestaurant(**{key: restaurant.get(key) for key in MealRestaurant.model_fields}),
        planned_start=meal["estimated_start_time"][:5],
        chosen=meal.get("pinned", False),
        stay=StopStay(minutes=meal["duration_minutes"], source="ai"),
    )


def unrouted_stops(day: dict, mode: str, stay_minutes: dict[str, int], meal_types: list[MealType]) -> list[ItineraryStop]:
    """동선이 없는 날: 장소 문서의 순서 그대로. 식당은 순서대로 그날 먹을 수 있는 끼니에 둔다."""
    stops: list[ItineraryStop] = []
    free = list(meal_types)
    for place in day["places"]:
        if place.get("kind") != "restaurant":
            stops.append(visit_stop(place, mode, stay_minutes))
        elif free:
            stops.append(chosen_meal(place, free.pop(0)))
        else:
            raise CannotConvert(f"{day['day']}일차 식당이 먹을 수 있는 끼니보다 많음")
    return stops


def routed_day(day: dict, mode: str, stay_minutes: dict[str, int], plan: dict) -> ItineraryDay:
    """동선이 있는 날: 동선의 순서와 식당을 쓰고, 그 뒤 장소 문서에서 빼거나 넣은 것을 반영한다."""
    route = plan["optimized_route"]
    places = {place["place_id"]: place for place in day["places"]}
    visits = {
        place_id: visit_stop(place, mode, stay_minutes)
        for place_id, place in places.items()
        if place.get("kind") != "restaurant"
    }

    stops: list[ItineraryStop] = []
    for visited_count in range(len(route["ordered_place_ids"]) + 1):
        stops += [
            planned_meal(meal)
            for meal in plan["selected_meals"]
            # 장소 문서에 넣은 식당(고정 끼니)을 그 뒤에 뺐으면 옮기지 않는다
            if meal["after_visit_count"] == visited_count
            and (meal.get("fixed_place_id") is None or meal["fixed_place_id"] in places)
        ]
        if visited_count < len(route["ordered_place_ids"]):
            place_id = route["ordered_place_ids"][visited_count]
            if place_id in visits:
                stops.append(visits[place_id])

    # 동선을 만든 뒤 넣은 곳은 그날 맨 뒤에 둔다
    excluded_reasons = {item["place_id"]: item["reason"] for item in route["excluded_places"]}
    known = {*route["ordered_place_ids"], *excluded_reasons}
    stops += [visit for place_id, visit in visits.items() if place_id not in known]
    used = {meal.restaurant.google_place_id for meal in stops if isinstance(meal, MealStop) and meal.restaurant}
    if added := [place["place_name"] for place in places.values() if place.get("kind") == "restaurant" and place["place_id"] not in used]:
        raise CannotConvert(f"{day['day']}일차에 동선을 만든 뒤 넣은 식당이 있음: {', '.join(added)}")

    return ItineraryDay(
        day=day["day"],
        stops=stops,
        excluded=[
            ExcludedStop(place=visits[place_id], reason=reason)
            for place_id, reason in excluded_reasons.items()
            if place_id in visits
        ],
        missed_meals=[MissedMeal(**meal) for meal in route["unallocated_meals"]],
        ai_routed=True,
    )


def convert_input(mode: str, trip_input: dict) -> dict:
    """직접 일정의 시각과 페이스를 두 일정이 같이 쓰는 칸으로 꺼낸다. 예전 칸(ai_settings)도 그대로 둔다."""
    if mode == "ai":
        return trip_input
    settings = trip_input.get("ai_settings") or {}
    return {
        **trip_input,
        **{key: settings.get(key) for key in ("entry_time", "departure_time", "daily_start_time", "pace")},
        "daily_end_time": "23:59:00" if settings else None,
    }


def convert_itinerary(mode: str, settings: TripSettings, places: dict, routes: dict | None) -> Itinerary:
    plans = {plan["daily_input"]["day"]: plan for plan in (routes["assigned_daily_plans"] if routes else [])}
    failures = {item["day"]: item["reason"] for item in (routes["failed_route_days"] if routes else [])}
    stay_minutes = {
        place_id: details["stay_minutes"] for plan in plans.values() for place_id, details in plan["place_details"].items()
    }
    trip_days = settings.trip_days()

    days = []
    for day in places["days"]:
        plan = plans.get(day["day"])
        trip_day = None if trip_days is None else trip_days[day["day"] - 1]
        # 이동만 하는 날의 빈 계획은 AI가 순서를 정한 것이 아니다
        if plan is not None and not trip_day.move_only:
            days.append(routed_day(day, mode, stay_minutes, plan))
        else:
            days.append(ItineraryDay(
                day=day["day"],
                stops=unrouted_stops(day, mode, stay_minutes, MEAL_TYPES if trip_day is None else trip_day.meals),
                route_failure=failures.get(day["day"]),
            ))

    return Itinerary(days=days, **{key: places.get(key) for key in ("hotel", "arrival_airport", "departure_airport", "ai_notes")})


def convert_schedule_day(route: dict, places: dict[str, dict]) -> dict:
    """하루 시간표를 새 모양으로 바꾼다. 시각·이동·안내는 그대로 두고, 이 시간표를 만든 일정(source)을 예전 계획에서 만든다."""
    daily_input, plan = route["daily_input"], route["optimized_route"]
    restaurants = {
        meal["selected"]["restaurant"]["google_place_id"]: meal["selected"]["restaurant"]
        for meal in route["selected_meals"]
        if meal["selected"]
    }

    source_stops = []
    for visited_count in range(len(plan["ordered_place_ids"]) + 1):
        source_stops += [
            {
                "place_id": meal["selected"] and meal["selected"]["restaurant"]["google_place_id"],
                "meal_type": meal["meal_type"],
                "minutes": meal["duration_minutes"],
            }
            for meal in route["selected_meals"]
            if meal["after_visit_count"] == visited_count
        ]
        if visited_count < len(plan["ordered_place_ids"]):
            place_id = plan["ordered_place_ids"][visited_count]
            source_stops.append({
                "place_id": place_id, "meal_type": None, "minutes": route["place_details"][place_id]["stay_minutes"],
            })

    def convert_visit(visit: dict) -> dict:
        place_id = visit["place"]["place_id"]
        if visit["activity_type"] == "meal":
            return {**visit, "category": restaurants.get(place_id, {}).get("category")}
        kind = DRINK_KINDS.get(visit["place"].get("planned_activity"))
        if visit["activity_type"] != "visit" or kind is None:
            return visit
        saved = places.get(place_id, {})
        return {**visit, "food_kind": kind, "category": saved.get("category"), "restaurant_id": saved.get("restaurant_id")}

    legs = [
        {**leg, "origin": convert_visit(leg["origin"]), "destination": convert_visit(leg["destination"])}
        for leg in route["transit_legs"]
    ]
    # 관람·식사 블록은 들른 곳마다 순서대로 하나씩 있다
    names = iter([leg["destination"]["place"]["place_name"] for leg in legs if leg["destination"]["activity_type"] != "end"])
    blocks = [
        {
            **block,
            **({"title": next(names)} if block["type"] in ("visit", "meal") else {}),
            # 영업시간을 모른다는 안내는 없앴다
            "notices": [notice for notice in block.get("notices", []) if notice["kind"] != "hours_unknown"],
        }
        for block in route["daily_schedule"]
    ]

    return DailyRouteResult.model_validate({
        "day": route["day"],
        "travel_date": route["travel_date"],
        "source": {
            "travel_date": daily_input["travel_date"],
            "start_at": daily_input["start_at"],
            "end_by": daily_input["end_by"],
            "start_place_id": daily_input["start"]["place_id"],
            "end_place_id": daily_input["end"]["place_id"],
            "stops": source_stops,
        },
        "transit_legs": legs,
        "daily_schedule": blocks,
    }).model_dump(mode="json")


def convert_trip(mode: str, trip_input: dict, places: dict, routes: dict | None, schedule: dict | None) -> dict[str, Any]:
    """예전 여행 문서의 칸으로 새 칸(input·itinerary·schedule)의 값을 만든다."""
    new_input = convert_input(mode, trip_input)
    itinerary = convert_itinerary(mode, TripSettings.model_validate(new_input), places, routes)
    places_by_id = {place["place_id"]: place for day in places["days"] for place in day["places"]}
    return {
        "input": new_input,
        "itinerary": itinerary.model_dump(mode="json"),
        "schedule": schedule and {
            "daily_routes": [convert_schedule_day(route, places_by_id) for route in schedule["daily_routes"]],
            "failed_schedule_days": schedule["failed_schedule_days"],
        },
    }


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    dry_run = "--dry-run" in sys.argv[1:]
    engine = create_db_engine(get_settings().database_url)

    # 장소 계획이 끝나지 않은 AI 일정(장소 문서 없음)은 바꿀 것이 없다
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                """
                select id, mode, input, places, routes, schedule
                from public.trips
                where itinerary is null and places is not null
                order by created_at
                """
            ),
        ).mappings().all()

    converted = 0
    for row in rows:
        try:
            new = convert_trip(row["mode"], row["input"], row["places"], row["routes"], row["schedule"])
        except CannotConvert as error:
            logger.warning("바꾸지 않음 %s: %s", row["id"], error)
            continue
        converted += 1
        if dry_run:
            continue
        with engine.begin() as conn:
            conn.execute(
                text(
                    """
                    update public.trips
                    set input = cast(:input as jsonb),
                        itinerary = cast(:itinerary as jsonb),
                        old_schedule = schedule,
                        schedule = cast(:schedule as jsonb)
                    where id = :trip_id
                    """
                ),
                {
                    "trip_id": row["id"],
                    **{
                        key: None if value is None else json.dumps(value, ensure_ascii=False)
                        for key, value in new.items()
                    },
                },
            )

    logger.info("%s %d개 / 대상 %d개", "바꿀 수 있는 여행" if dry_run else "바꾼 여행", converted, len(rows))


if __name__ == "__main__":
    main()
