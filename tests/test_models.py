"""여행 입력과 일정, 교통 구간 모델의 검증."""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from backend.models.itinerary import Itinerary, MealStop, VisitStop
from backend.models.schedule import RouteVisit, TransitLeg, TransitResult, TransitRoute
from backend.models.trip_input import SelectedPlace, TravelPlanningInput, TripSettings
from tests.fakes import PLACES, itinerary_day, meal_stop, route_place, visit_stop

TOKYO = ZoneInfo("Asia/Tokyo")


def make_input(**fields) -> TravelPlanningInput:
    values = {
        "entry_date": date(2027, 1, 15),
        "entry_time": time(10, 0),
        "departure_date": date(2027, 1, 17),
        "departure_time": time(22, 0),
        "prefecture": "오사카",
        "pace": "널널",
    }
    values.update(fields)
    return TravelPlanningInput(**values)


def test_input_defaults():
    trip = make_input()

    assert trip.style == "균형 있게"
    assert (trip.daily_start_time, trip.daily_end_time) == (time(9, 0), time(21, 0))
    assert trip.visit_places == []
    assert trip.reserved_hotel is None
    assert (trip.entry_airport_code, trip.departure_airport_code) == (None, None)


@pytest.mark.parametrize(
    "fields",
    [
        {"entry_date": date(2027, 1, 18)},
        # 같은 날 출국 시각이 입국 시각보다 빠름
        {"departure_date": date(2027, 1, 15), "departure_time": time(9, 0)},
    ],
)
def test_input_rejects_departure_not_after_entry(fields):
    with pytest.raises(ValidationError, match="출국 일시는 입국 일시보다 늦어야 합니다"):
        make_input(**fields)


def test_input_limits_trip_length():
    # 1월 15일 입국이면 22일 출국(7박 8일)까지 허용
    assert len(make_input(departure_date=date(2027, 1, 22)).trip_days()) == 8

    with pytest.raises(ValidationError, match="여행 기간은 최대 7박 8일입니다"):
        make_input(departure_date=date(2027, 1, 23))


def test_input_rejects_start_not_before_end():
    with pytest.raises(ValidationError, match="하루 일정 시작 시간은 종료 시간보다 빨라야 합니다"):
        make_input(daily_start_time=time(21, 0), daily_end_time=time(21, 0))


def test_input_rejects_when_every_day_is_move_only():
    # 1박 2일, 21:00 입국(22:00 공항 출발)·10:00 출국(08:00 공항 도착 마감)
    with pytest.raises(ValidationError, match="활동할 수 있는 시간이 없어 일정을 만들 수 없습니다"):
        make_input(
            entry_time=time(21, 0),
            departure_date=date(2027, 1, 16),
            departure_time=time(10, 0),
        )


def test_input_rejects_duplicate_places():
    place = SelectedPlace(**PLACES["오사카성"])

    with pytest.raises(ValidationError, match="같은 장소를 여러 번 요청할 수 없습니다"):
        make_input(visit_places=[place, place])


def test_input_requires_both_airports_or_neither():
    trip = make_input(entry_airport_code="KIX", departure_airport_code="ITM")
    assert (trip.entry_airport_code, trip.departure_airport_code) == ("KIX", "ITM")

    with pytest.raises(ValidationError, match="입국·출국 공항은 함께 지정하거나 둘 다 비워야 합니다"):
        make_input(entry_airport_code="KIX")


def make_settings(**fields) -> TripSettings:
    # 직접 일정에서 모두 정한 날짜·시각·페이스
    return TripSettings(**{
        "entry_date": date(2027, 1, 15), "departure_date": date(2027, 1, 17),
        "entry_time": time(10, 0), "departure_time": time(22, 0),
        "daily_start_time": time(9, 0), "daily_end_time": time(21, 0), "pace": "널널", **fields,
    })


NO_TIMES = dict.fromkeys(("entry_time", "departure_time", "daily_start_time", "daily_end_time"))


def test_settings_give_trip_days_only_when_dates_and_times_are_set():
    assert [day.day for day in make_settings().trip_days()] == [1, 2, 3]
    assert make_settings().day_count() == 3

    # 시각을 정하지 않았으면 일수만 안다. 날짜를 정하지 않았으면 일수도 모른다
    assert (make_settings(**NO_TIMES).day_count(), make_settings(**NO_TIMES).trip_days()) == (3, None)
    no_dates = make_settings(entry_date=None, departure_date=None)
    assert (no_dates.day_count(), no_dates.trip_days()) == (None, None)


def test_settings_meals_follow_pace():
    # 20:00 출국(18:00 마감)이면 마지막 날 저녁은 빼곡(60분)일 때만 먹을 수 있다. 페이스를 정하기 전에는 빼곡으로 본다
    meals = {
        pace: make_settings(departure_time=time(20, 0), pace=pace).trip_days()[-1].meals for pace in ("널널", "빼곡", None)
    }
    assert meals == {"널널": ["lunch"], "빼곡": ["lunch", "dinner"], None: ["lunch", "dinner"]}


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"departure_date": None}, "입국일과 출국일은 함께 정해야 합니다"),
        ({"entry_time": None}, "입출국 시각과 하루 시작·끝 시각은 함께 정해야 합니다"),
        ({"departure_date": date(2027, 1, 14)}, "출국일은 입국일보다 앞일 수 없습니다"),
        ({"departure_date": date(2027, 1, 23)}, "여행 기간은 최대 7박 8일입니다"),
    ],
)
def test_settings_reject_partial_or_invalid_values(fields, message):
    with pytest.raises(ValidationError, match=message):
        make_settings(**fields)


def test_settings_check_times_against_dates_when_building_trip_days():
    # 날짜와 시각을 따로 정하는 중에는 어긋날 수 있어, 일차를 계산할 때 검사한다
    same_day = make_settings(departure_date=date(2027, 1, 15), departure_time=time(9, 0))

    with pytest.raises(ValidationError, match="출국 일시는 입국 일시보다 늦어야 합니다"):
        same_day.trip_days()


def test_itinerary_reads_stops_by_kind():
    itinerary = Itinerary(days=[itinerary_day(1, visit_stop("a"), meal_stop("lunch"), visit_stop("cafe", "cafe"))])

    day = Itinerary.model_validate(itinerary.model_dump(mode="json")).days[0]

    assert [type(stop) for stop in day.stops] == [VisitStop, MealStop, VisitStop]
    assert [stop.place_id for stop in day.visits()] == ["a", "cafe"]
    assert [meal.meal_type for meal in day.meals()] == ["lunch"]


def test_activity_is_saved_without_surrounding_spaces():
    # 빈 칸만 적은 할 일은 비워 둔 것과 같다(동선을 만들 때 AI가 채운다)
    assert [visit_stop("a", planned_activity=value).planned_activity for value in ("  산책해요 ", "   ")] == ["산책해요", ""]


@pytest.mark.parametrize("planned_start", ["9:00", "24:00", "12:60", "정오"])
def test_planned_start_is_hour_and_minute(planned_start):
    with pytest.raises(ValidationError):
        meal_stop("lunch", planned_start=planned_start)


def make_leg(destination_type: str, next_departure_at: datetime | None) -> TransitLeg:
    departure = datetime(2027, 1, 15, 10, 0, tzinfo=TOKYO)
    arrival = departure + timedelta(minutes=20)
    return TransitLeg(
        origin=RouteVisit(place=route_place("a"), activity_type="start"),
        destination=RouteVisit(place=route_place("b"), activity_type=destination_type),
        requested_departure_at=departure,
        transit=TransitResult(
            success=True, departure_at=departure, arrival_at=arrival, route_summary="노선",
        ),
        move_skipped=False,
        scheduled_arrival_at=arrival,
        travel_minutes=20,
        next_departure_at=next_departure_at,
    )


def test_transit_result_keeps_every_route_and_reads_results_saved_before_it():
    departure, arrival = datetime(2027, 1, 15, 10, 5, tzinfo=TOKYO), datetime(2027, 1, 15, 10, 25, tzinfo=TOKYO)
    result = TransitResult(
        success=True, departure_at=departure, arrival_at=arrival, route_summary="미도스지선", fare_yen=240,
        routes=[
            TransitRoute(
                departure_at=departure, arrival_at=arrival, route_summary="미도스지선",
                fare_yen=240, walk_minutes=5, boarding_place="난바", boarding_at=departure,
            ),
            TransitRoute(departure_at=departure, arrival_at=arrival, route_summary="도보", walk_minutes=20),
        ],
    )

    # 여행 문서와 교통 구간 캐시는 JSON으로 저장했다가 읽는다
    assert TransitResult.model_validate_json(result.model_dump_json()) == result
    # 전체 경로를 남기기 전에 저장한 결과에는 routes가 없다
    assert TransitResult.model_validate(result.model_dump(mode="json", exclude={"routes"})).routes == []


def test_next_departure_is_empty_only_at_final_destination():
    later = datetime(2027, 1, 15, 11, 0, tzinfo=TOKYO)

    assert make_leg("visit", later).next_departure_at == later
    assert make_leg("end", None).next_departure_at is None

    with pytest.raises(ValidationError, match="다음 출발 시각은 최종 도착지에서만 비어 있어야 합니다"):
        make_leg("visit", None)
    with pytest.raises(ValidationError, match="다음 출발 시각은 최종 도착지에서만 비어 있어야 합니다"):
        make_leg("end", later)
