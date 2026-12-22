"""일정 문서를 저장하거나 AI 동선·시간표를 만들기 전에 확인하는 규칙.

- `check_itinerary`: 저장할 일정을 확인한다. 화면이 막는 것(하루 끼니 수, 같은 들를 곳 두 번 등)을 서버도 지킨다(422)
- `forget_stays_of_changed_activities`: 할 일을 고친 곳의 관람 시간을 다음 AI 동선 때 다시 조사하게 한다
- `plan_problems`: 지금 일정으로 AI 동선이나 시간표를 만들 수 없는 이유를 모은다. 화면의 만들기 창이 미리 보여 주고,
  만들 때도 다시 확인한다. 장소를 옮기거나 날짜를 바꾸는 중에도 저장은 할 수 있어야 해서 저장할 때는 보지 않는다
"""

from collections import Counter
from datetime import datetime
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, Field, ValidationError

from backend.models.itinerary import Itinerary, ItineraryDay, ItineraryStop, MealStop, VisitStop
from backend.models.trip_days import MealType, TripDay
from backend.models.trip_input import TripSettings
from backend.repositories.airports import AirportRepository
from backend.repositories.restaurants import RestaurantRepository
from backend.rules import (
    MAX_ACTIVITY_LENGTH,
    MAX_PLACE_ADDRESS_LENGTH,
    MAX_PLACE_NAME_LENGTH,
    MAX_PLACES_PER_DAY,
    MAX_STAY_MINUTES,
    MAX_TRIP_DAYS,
    MEAL_MINUTES,
    MEAL_START_WINDOWS,
    MIN_STAY_MINUTES,
)
from backend.services.opening_hours import google_opening_intervals
from backend.services.place_opening_hours import PlaceOpeningHoursService
from backend.services.restaurant_candidates import load_restaurant_details

MEAL_LABELS: dict[MealType, str] = {"lunch": "점심", "dinner": "저녁"}
MINUTES_PER_DAY = 1440

# 무엇을 만들지: AI 동선(routes), 시간표(schedule)
PlanGoal = Literal["routes", "schedule"]


def validation_reason(error: ValidationError) -> str:
    """입력 검증(날짜·기간·시각)의 이유만 모은다."""
    return " ".join(item["msg"].removeprefix("Value error, ") for item in error.errors())


def day_names(days: list[int]) -> str:
    return ", ".join(f"{day}일차" for day in days)


def check_itinerary(
    edited: Itinerary,
    stored: Itinerary | None,
    settings: TripSettings,
    airports: AirportRepository,
) -> Itinerary:
    """저장할 일정을 확인한다. 어긋나면 422.

    A의 기록은 화면이 보낸 값 대신 stored(저장된 일정, 새 직접 일정은 None)의 값으로 두고, 동선이 실패한 날은 저장된 것보다 늘리지 않는다.
    """
    day_count = settings.day_count()
    if day_count is None:
        # 날짜를 정하지 않은 일정은 일차 수를 화면에서 정한다
        day_count = len(edited.days)
        if not 1 <= day_count <= MAX_TRIP_DAYS:
            raise HTTPException(status_code=422, detail=f"일정은 1일부터 최대 {MAX_TRIP_DAYS}일까지 만들 수 있습니다.")
    if [day.day for day in edited.days] != list(range(1, day_count + 1)):
        raise HTTPException(status_code=422, detail="모든 일차를 순서대로 한 번씩 넣어 주세요.")

    # AI 동선은 뺀 곳도 함께 살펴보므로 같이 센다
    crowded_days = [day.day for day in edited.days if len(day.stops) + len(day.excluded) > MAX_PLACES_PER_DAY]
    if crowded_days:
        raise HTTPException(
            status_code=422,
            detail=f"하루에 장소는 {MAX_PLACES_PER_DAY}곳까지 넣을 수 있어요: {day_names(crowded_days)}",
        )

    check_meal_seats(edited)
    check_texts(edited, stored)

    # 직접 고친 시간만 고를 수 있는 범위인지 본다. AI가 정한 시간은 그 범위를 벗어날 수 있고,
    # 할 일을 고쳐 다시 조사할 것으로 표시한 뒤에도(default) 그대로 남아 있어 하루를 넘지 않는지만 본다
    if any(
        not MIN_STAY_MINUTES <= stop.stay.minutes <= MAX_STAY_MINUTES
        if stop.stay.source == "user"
        else stop.stay.minutes > MINUTES_PER_DAY
        for day in edited.days
        for stop in [*day.stops, *(item.place for item in day.excluded)]
    ):
        raise HTTPException(status_code=422, detail="머무는 시간은 10분부터 10시간까지 정할 수 있어요.")

    check_duplicates(edited)

    # 직접 일정에는 A의 기록과 요청 장소가 없다
    ai_notes = stored.ai_notes if stored else None
    requested_place_ids = (
        {requested.request_id: requested.place_id for requested in ai_notes.requested_places} if ai_notes else {}
    )
    visits = [stop for day in edited.days for stop in day.visits_with_excluded()]
    mismatched = [
        stop.place_name
        for stop in visits
        if stop.request_id is not None and requested_place_ids.get(stop.request_id) != stop.place_id
    ]
    if mismatched:
        raise HTTPException(
            status_code=422,
            detail=f"요청 장소 번호가 요청한 장소와 맞지 않습니다: {', '.join(mismatched)}",
        )

    chosen_airports = [airport for airport in (edited.arrival_airport, edited.departure_airport) if airport is not None]
    if chosen_airports:
        known_ids = {airport.place_id for airport in airports.list_candidates()}
        unknown = sorted({airport.place_name for airport in chosen_airports if airport.place_id not in known_ids})
        if unknown:
            raise HTTPException(status_code=422, detail=f"공항 목록에 없는 공항입니다: {', '.join(unknown)}")

    return edited.model_copy(update={
        "days": drop_added_failures(edited.days, stored.days if stored else []),
        "ai_notes": ai_notes,
    })


def drop_added_failures(days: list[ItineraryDay], stored_days: list[ItineraryDay]) -> list[ItineraryDay]:
    """저장된 일정에 없는 동선 실패 표시를 지운다.

    실패한 날만 다시 만드는 실행은 횟수를 쓰지 않으므로 화면이 실패한 날을 늘릴 수 없어야 한다.
    다른 탭에서 이미 다시 만든 날을 예전 편집으로 덮어쓸 때도 그날의 실패 표시가 지워진다.
    """
    stored_failed = {day.day for day in stored_days if day.route_failure is not None}
    # 일차를 맞바꾸거나 지우면 실패한 날이 다른 일차로 옮겨진다. 저장된 일정에서 표시가 사라진 날 수만큼은 옮겨진 것으로 본다
    moved = len(stored_failed - {day.day for day in days if day.route_failure is not None})
    kept = []
    for day in days:
        if day.route_failure is not None and day.day not in stored_failed:
            if moved > 0:
                moved -= 1
            else:
                day = day.model_copy(update={"route_failure": None})
        kept.append(day)
    return kept


def forget_stays_of_changed_activities(edited: Itinerary, stored: Itinerary) -> Itinerary:
    """할 일을 고친 관광지의 머무는 시간이 AI가 조사한 값이면 기본값으로 표시한다.

    시간은 그대로 두고(시간표는 이 시간으로 만든다), 다음에 AI 동선을 만들 때 고친 할 일로 다시 조사한다.
    """
    stored_activities = {
        stop.id: stop.planned_activity for day in stored.days for stop in day.visits_with_excluded()
    }

    def forgotten(stop: ItineraryStop) -> ItineraryStop:
        if (
            not isinstance(stop, VisitStop)
            or stop.stay.source != "ai"
            or stored_activities.get(stop.id, stop.planned_activity) == stop.planned_activity
        ):
            return stop
        return stop.model_copy(update={"stay": stop.stay.model_copy(update={"source": "default"})})

    return edited.model_copy(update={
        "days": [day.model_copy(update={"stops": [forgotten(stop) for stop in day.stops]}) for day in edited.days],
    })


def check_meal_seats(itinerary: Itinerary) -> None:
    """하루에 점심·저녁을 하나씩만 두고 점심이 저녁보다 앞인지 확인한다(422)."""
    for day in itinerary.days:
        meal_types = [meal.meal_type for meal in day.meals()]
        if len(meal_types) != len(set(meal_types)):
            raise HTTPException(status_code=422, detail=f"식당은 하루에 점심과 저녁 하나씩만 넣을 수 있어요: {day.day}일차")
        if meal_types == ["dinner", "lunch"]:
            raise HTTPException(status_code=422, detail=f"점심은 저녁보다 앞에 있어야 해요: {day.day}일차")


def check_texts(edited: Itinerary, stored: Itinerary | None) -> None:
    """AI에게 보내는 글의 길이를 확인한다(장소·식당 이름과 주소, 도시, 활동). 넘으면 422.

    이름·주소·도시는 화면에서 적는 글이 아니라 평소에는 걸리지 않는다.
    AI가 쓴 활동은 상한보다 길 수 있어, 저장된 글 그대로면 두고 새로 적거나 고친 활동만 본다.
    """
    visits = [stop for day in edited.days for stop in day.visits_with_excluded()]
    anchors = [anchor for anchor in (edited.hotel, edited.arrival_airport, edited.departure_airport) if anchor is not None]
    restaurants = [meal.restaurant for day in edited.days for meal in day.meals() if meal.restaurant is not None]
    names = [
        *(place.place_name for place in [*visits, *anchors]),
        *(restaurant.name for restaurant in restaurants),
        *(stop.city for stop in visits if stop.city),
    ]
    addresses = [place.address for place in [*visits, *anchors, *restaurants]]
    if (
        any(len(name) > MAX_PLACE_NAME_LENGTH for name in names)
        or any(len(address) > MAX_PLACE_ADDRESS_LENGTH for address in addresses)
    ):
        raise HTTPException(status_code=422, detail="이름이나 주소가 너무 긴 장소가 있어요.")

    stored_activities = (
        {stop.planned_activity for day in stored.days for stop in day.visits_with_excluded()}
        if stored
        else set()
    )
    too_long = [
        stop.place_name
        for stop in visits
        if len(stop.planned_activity) > MAX_ACTIVITY_LENGTH and stop.planned_activity not in stored_activities
    ]
    if too_long:
        raise HTTPException(
            status_code=422,
            detail=f"할 일은 {MAX_ACTIVITY_LENGTH}자까지 적을 수 있어요: {', '.join(too_long)}",
        )


def check_duplicates(itinerary: Itinerary) -> None:
    """같은 들를 곳(관광지·카페·바)을 여행에 두 번 넣지 않았는지 확인한다(422).

    점심·저녁의 식당은 보지 않는다. 주변에 식당이 적으면 AI가 여러 날에 같은 식당을 배정하고,
    식당 바꾸기에서도 다른 날에 있는 식당을 알고 고를 수 있다.
    """
    visits = [stop for day in itinerary.days for stop in day.visits_with_excluded()]
    counts = Counter(stop.place_id for stop in visits)
    duplicated = list(dict.fromkeys(stop.place_name for stop in visits if counts[stop.place_id] > 1))
    if duplicated:
        raise HTTPException(status_code=422, detail=f"같은 장소가 두 번 들어 있습니다: {', '.join(duplicated)}")


class TripProblem(BaseModel):
    # AI 동선이나 시간표를 만들 수 없는 이유 하나. 화면은 문구를 그대로 보여 주고, 종류로 고칠 곳(날짜·숙소·공항 고르기)을 잇는다
    kind: Literal[
        "missing_dates",
        "too_many_days",
        "missing_hotel",
        "missing_arrival_airport",
        "missing_departure_airport",
        "no_places",
        "invalid_times",
        "move_only_places",
        "too_many_restaurants",
        "unfit_restaurants",
    ]
    message: str = Field(description="사용자에게 보여 줄 이유와 고칠 방법")


def time_cause(settings: TripSettings, day: int, last_day: int) -> str:
    """안내 문구 앞머리: 첫날은 입국 시각, 마지막 날은 출국 시각 때문에 활동 시간이 줄어든다(당일 여행은 둘 다라 적지 않는다)."""
    if last_day == 1:
        return ""
    if day == 1:
        return f"{settings.entry_time:%H:%M}에 입국하면 "
    if day == last_day:
        return f"{settings.departure_time:%H:%M}에 출국하면 "
    return ""


def can_eat_during(
    opening_intervals: list[tuple[int, int]],
    trip_day: TripDay,
    meal_type: MealType,
    meal_minutes: int,
    end_is_strict: bool,
) -> bool:
    """그날 이 끼니를 식당이 영업하는 동안 먹을 수 있는지. 식사는 시작 허용 시간대 안, 활동 시작 뒤에 시작하고
    식사 내내 영업해야 하며, 출국일은 마감 전에 끝나야 한다(동선 응답 검증과 같은 조건). 시각은 여행 날짜 0시 기준 분이다."""
    def minutes(value: datetime) -> int:
        return value.hour * 60 + value.minute

    window_start, window_end = MEAL_START_WINDOWS[meal_type]
    earliest = max(minutes(window_start), minutes(trip_day.start_at))
    latest = minutes(window_end)
    if end_is_strict:
        latest = min(latest, minutes(trip_day.end_by) - meal_minutes)
    return any(
        max(earliest, opened) <= min(latest, closed - meal_minutes)
        for opened, closed in opening_intervals
    )


def unfit_restaurant(
    trip_day: TripDay,
    meal: MealStop,
    intervals: list[tuple[int, int]] | None,
    settings: TripSettings,
    end_is_strict: bool,
) -> TripProblem | None:
    """고른 식당이 그날 그 끼니에 열지 않으면 그 이유. 영업시간을 모르면 먹을 수 있다고 본다."""
    minutes = meal.stay.minutes if meal.stay.source == "user" else MEAL_MINUTES[settings.pace or "빼곡"]
    if intervals is None or can_eat_during(intervals, trip_day, meal.meal_type, minutes, end_is_strict):
        return None
    label = MEAL_LABELS[meal.meal_type]
    reason = f"{label} 시간에 영업하지 않는 식당이 있어요" if intervals else "그날 쉬는 식당이 있어요"
    return TripProblem(
        kind="unfit_restaurants",
        message=f"{reason}: {trip_day.day}일차 {label} {meal.restaurant.name}. 다른 식당으로 바꾸거나 다른 날로 옮겨 주세요.",
    )


def plan_problems(
    goal: PlanGoal,
    settings: TripSettings,
    itinerary: Itinerary,
    days: list[int] | None,
    restaurants: RestaurantRepository,
    place_opening_hours: PlaceOpeningHoursService,
    ai_max_trip_days: int,
) -> list[TripProblem]:
    """이 일정과 설정으로 AI 동선(routes)이나 시간표(schedule)를 만들 수 없는 이유를 모두 모은다(없으면 빈 목록).

    둘 다 날짜·시각·숙소·공항을 정하고 한 곳 이상 넣어야 한다. 시간표는 이것만 보고, 어긋나는 것은 만든 뒤에 안내한다.
    AI 동선은 한 번에 계획하는 일차 수가 AI 최대 일수를 넘지 않아야 하고, 입출국 시각 때문에 이동만 하는 날에 넣은 곳과
    먹을 수 없는 끼니의 식당이 없어야 하며, 고른 식당이 고른 끼니에 열어야 한다.
    시각을 정하지 않았으면(창에서 아직 고르지 않음) 시각과 상관없는 이유만 본다.
    days를 주면(그 일차만 다시 최적화) 일차별 이유는 그 날들만 본다.
    """
    day_count = len(itinerary.days)
    planned_count = day_count if days is None else len(days)
    problems = [
        TripProblem(kind=kind, message=message)
        for kind, blocked, message in (
            ("missing_dates", settings.entry_date is None, "여행 날짜를 아직 정하지 않았어요."),
            (
                "too_many_days",
                goal == "routes" and planned_count > ai_max_trip_days,
                f"AI 동선은 최대 {ai_max_trip_days}일까지인데 지금 일정은 {planned_count}일이에요.",
            ),
            ("missing_hotel", itinerary.hotel is None, "숙소를 아직 정하지 않았어요."),
            ("missing_arrival_airport", itinerary.arrival_airport is None, "입국 공항을 아직 정하지 않았어요."),
            ("missing_departure_airport", itinerary.departure_airport is None, "출국 공항을 아직 정하지 않았어요."),
            (
                "no_places",
                not any(day.stops for day in itinerary.days),
                "넣은 장소가 없어요. 가고 싶은 장소를 먼저 넣어 주세요.",
            ),
        )
        if blocked
    ]
    try:
        trip_days = settings.trip_days()
    except ValidationError as error:
        return [*problems, TripProblem(kind="invalid_times", message=validation_reason(error))]
    if trip_days is None or goal == "schedule":
        return problems

    for trip_day, day in zip(trip_days, itinerary.days, strict=True):
        if days is not None and day.day not in days:
            continue
        cause = time_cause(settings, day.day, day_count)
        if trip_day.move_only:
            if day.stops:
                way = "공항에서 숙소로" if day.day == 1 else "숙소에서 공항으로"
                problems.append(TripProblem(
                    kind="move_only_places",
                    message=(
                        f"{cause}{day.day}일차는 {way} 이동만 해요. "
                        f"{day.day}일차 장소 {len(day.stops)}곳을 다른 날로 옮겨 주세요."
                    ),
                ))
            continue

        extra = [meal for meal in day.meals() if meal.meal_type not in trip_day.meals]
        if extra:
            names = "·".join(MEAL_LABELS[meal.meal_type] for meal in extra)
            allowed = "·".join(MEAL_LABELS[meal_type] for meal_type in trip_day.meals)
            state = f"{allowed}만 먹어요" if allowed else "식사를 넣을 시간이 없어요"
            problems.append(TripProblem(
                kind="too_many_restaurants",
                message=f"{cause}{day.day}일차는 {state}. {names} 식당을 빼거나 다른 날로 옮겨 주세요.",
            ))

    return problems + unfit_restaurants(settings, itinerary, trip_days, days, restaurants, place_opening_hours)


def unfit_restaurants(
    settings: TripSettings,
    itinerary: Itinerary,
    trip_days: list[TripDay],
    days: list[int] | None,
    restaurants: RestaurantRepository,
    place_opening_hours: PlaceOpeningHoursService,
) -> list[TripProblem]:
    """고른 끼니에 열지 않는 식당을 모은다. DB 식당은 DB의 영업시간으로, 지도·검색으로 고른 식당은 조회해 둔 영업시간이 있으면 그것으로 본다."""
    google_hours = place_opening_hours.stored([
        meal.restaurant.google_place_id
        for day in itinerary.days
        for meal in day.meals()
        if meal.chosen and meal.restaurant.restaurant_id is None
    ])
    problems = []
    for trip_day, day in zip(trip_days, itinerary.days, strict=True):
        meals = [meal for meal in day.meals() if meal.chosen and meal.meal_type in trip_day.meals]
        if not meals or (days is not None and day.day not in days):
            continue
        # 고른 DB 식당이 없으면 DB를 읽지 않는다
        restaurant_ids = [meal.restaurant.restaurant_id for meal in meals if meal.restaurant.restaurant_id]
        details = (
            load_restaurant_details(restaurants, restaurants.fetch_restaurants(restaurant_ids), trip_day.travel_date)
            if restaurant_ids
            else {}
        )
        for meal in meals:
            restaurant = meal.restaurant
            if restaurant.restaurant_id is not None:
                found = details.get(restaurant.restaurant_id)
                intervals = found and found.opening_intervals
            else:
                intervals = google_opening_intervals(
                    google_hours.get(restaurant.google_place_id, {}), trip_day.travel_date,
                )
            problem = unfit_restaurant(trip_day, meal, intervals, settings, day.day == len(itinerary.days))
            if problem is not None:
                problems.append(problem)
    return problems
