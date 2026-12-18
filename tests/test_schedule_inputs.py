"""C(시간표) 단계의 영업시간 조회와 하루 입력 구성."""

from datetime import date, datetime, time

import pytest
import requests

from backend.graphs.nodes.schedule_inputs import (
    build_schedule_inputs_node,
    look_up_opening_hours_node,
    schedule_source,
)
from backend.models.itinerary import ExcludedStop, Itinerary, ItineraryDay
from backend.models.places import ArrivalAirportInfo, DepartureAirportInfo, HotelInfo
from backend.models.trip_input import TripSettings
from tests.fakes import BASE_LAT, BASE_LNG, itinerary_day, meal_stop, visit_stop

# 1월 15일(금)~17일(일). 20:00 출국이라 공항 도착 마감은 18:00
SETTINGS = TripSettings(
    entry_date=date(2027, 1, 15), departure_date=date(2027, 1, 17), entry_time=time(10, 0), departure_time=time(20, 0),
    daily_start_time=time(9, 0), daily_end_time=time(21, 0), pace="널널",
)


def anchor(model, place_id: str):
    return model(place_name=place_id, place_id=place_id, latitude=BASE_LAT, longitude=BASE_LNG, address="주소")


def make_itinerary(*days: ItineraryDay) -> Itinerary:
    # 주지 않은 날은 비어 있다
    given = {day.day: day for day in days}
    return Itinerary(
        days=[given.get(day, itinerary_day(day)) for day in (1, 2, 3)],
        hotel=anchor(HotelInfo, "pid-hotel"),
        arrival_airport=anchor(ArrivalAirportInfo, "pid-kix"),
        departure_airport=anchor(DepartureAirportInfo, "pid-itm"),
    )


def stage_state(itinerary: Itinerary, days: list[int], opening_hours: dict | None = None) -> dict:
    return {
        "itinerary": itinerary, "trip_days": SETTINGS.trip_days(), "days": days, "opening_hours": opening_hours or {},
    }


def google_hours(open_hour: int, close_hour: int) -> dict:
    # 매일 같은 시간에 여는 곳의 Google 영업시간
    return {"periods": [
        {"open": {"day": day, "hour": open_hour, "minute": 0}, "close": {"day": day, "hour": close_hour, "minute": 0}}
        for day in range(7)
    ]}


def test_looks_up_only_places_not_in_db_and_not_looked_up_before(runtime, services):
    itinerary = make_itinerary(
        itinerary_day(
            1,
            visit_stop("pid-a"), visit_stop("pid-known"),
            # DB에 있는 카페·식당은 DB에서 읽는다
            visit_stop("g-2", "cafe", restaurant_id="2"), meal_stop("lunch", "1"),
            # 지도·검색으로 고른 바·식당, 추천 식당이 없는 식사
            visit_stop("pid-bar", "bar"), meal_stop("dinner", None, "pid-map"),
            excluded=[ExcludedStop(place=visit_stop("pid-out"), reason="시간이 부족해요")],
        ),
        itinerary_day(2, visit_stop("pid-a"), visit_stop("pid-b"), meal_stop("lunch", restaurant=None, chosen=False)),
        itinerary_day(3, visit_stop("pid-c")),
    )

    update = look_up_opening_hours_node(stage_state(itinerary, [1, 2], {"pid-known": google_hours(9, 17)}), runtime)

    # 계산하지 않는 3일차와 동선에서 뺀 곳은 조회하지 않고, 같은 장소는 한 번만 조회한다
    assert sorted(services.places.hour_lookups) == ["pid-a", "pid-b", "pid-bar", "pid-map"]
    assert set(update["opening_hours"]) == {"pid-a", "pid-b", "pid-bar", "pid-map"}


def test_failed_lookup_leaves_place_unknown(runtime, services, monkeypatch):
    look_up = services.places.get_regular_opening_hours

    def failing(place_id: str) -> dict:
        if place_id == "pid-a":
            raise requests.ConnectionError("연결 실패")
        return look_up(place_id)

    monkeypatch.setattr(services.places, "get_regular_opening_hours", failing)
    itinerary = make_itinerary(itinerary_day(1, visit_stop("pid-a"), visit_stop("pid-b")))

    update = look_up_opening_hours_node(stage_state(itinerary, [1]), runtime)

    # 조회하지 못한 곳은 남기지 않아 다음에 만들 때 다시 조회하고, 이번에는 영업시간을 모르는 곳으로 둔다
    assert set(update["opening_hours"]) == {"pid-b"}
    [day_input] = build_schedule_inputs_node(stage_state(itinerary, [1], update["opening_hours"]), runtime)["day_inputs"]
    assert [visit.opening_intervals for visit in day_input.visits[1:-1]] == [None, [(540, 1260)]]


def test_no_lookup_without_places(runtime, services):
    assert look_up_opening_hours_node(stage_state(make_itinerary(), [1, 2, 3]), runtime) == {}
    assert services.places.hour_lookups == []


def test_day_inputs_follow_itinerary_order_and_times(runtime, services):
    itinerary = make_itinerary(
        itinerary_day(
            1,
            visit_stop("pid-a", minutes=40, source="user"),
            meal_stop("lunch", "1", planned_start="12:30", minutes=90, source="ai"),
            visit_stop("g-2", "cafe", restaurant_id="2", category="카페"),
        ),
        itinerary_day(3, meal_stop("lunch", None, "pid-map"), visit_stop("pid-c")),
    )

    first, last = build_schedule_inputs_node(
        stage_state(itinerary, [1, 3], {"pid-a": google_hours(9, 17), "pid-map": google_hours(12, 20)}), runtime,
    )["day_inputs"]

    # 첫날은 입국 1시간 뒤 공항에서 출발해 숙소로, 마지막 날은 숙소에서 출국 공항으로 간다(18:00 마감)
    assert (first.day, first.start_at, first.end_time_is_strict, first.move_only) == (1, datetime(2027, 1, 15, 11, 0), False, False)
    assert (last.day, last.end_by, last.end_time_is_strict) == (3, datetime(2027, 1, 17, 18, 0), True)
    assert [(visit.activity_type, visit.place.place_id, visit.duration_minutes) for visit in first.visits] == [
        ("start", "pid-kix", 0), ("visit", "pid-a", 40), ("meal", "g-1", 90), ("visit", "g-2", 60), ("end", "pid-hotel", 0),
    ]
    assert [visit.place.place_id for visit in last.visits] == ["pid-hotel", "pid-map", "pid-c", "pid-itm"]

    # 영업시간은 DB 식당·카페면 DB, 아니면 조회해 둔 값에서 그날 구간을 구한다. 조회해 두지 않은 곳은 모른다
    assert [visit.opening_intervals for visit in first.visits[1:-1]] == [[(540, 1020)], [(660, 1320)], [(660, 1320)]]
    assert [visit.opening_intervals for visit in last.visits[1:-1]] == [[(720, 1200)], None]

    # 카페는 관광지처럼 들르고 종류를 함께 담는다
    _, sight, lunch, cafe, _ = first.visits
    assert (sight.food_kind, sight.category) == (None, None)
    assert (cafe.food_kind, cafe.category, cafe.restaurant_id) == ("cafe", "카페", "2")
    assert (lunch.meal_type, lunch.category, lunch.restaurant_id) == ("lunch", "라멘", "1")


def test_meal_anchor_is_nearer_neighbor_and_meal_without_restaurant_stays_at_previous_place(runtime, services):
    # 식당(기준점에서 북쪽 0.001도)은 앞의 pid-far(0.02도)보다 뒤의 pid-near(0도)에 가깝다
    far, near = visit_stop("pid-far", latitude=BASE_LAT + 0.02), visit_stop("pid-near")
    itinerary = make_itinerary(
        itinerary_day(1, far, meal_stop("lunch", "1"), near),
        # 식당이 없는 식사는 앞 장소 주변이고, 앞 장소가 없으면 출발지(숙소) 주변이다
        itinerary_day(2, meal_stop("lunch", restaurant=None, chosen=False), far, meal_stop("dinner", restaurant=None, chosen=False)),
    )

    first, second = build_schedule_inputs_node(stage_state(itinerary, [1, 2]), runtime)["day_inputs"]

    assert first.visits[2].anchor_place_id == "pid-near"
    assert [
        (visit.place.place_id, visit.place.place_type, visit.anchor_place_id, visit.restaurant_id)
        for visit in second.visits
        if visit.activity_type == "meal"
    ] == [("pid-hotel", "hotel", "pid-hotel", None), ("pid-far", "attraction", "pid-far", None)]


def test_schedule_source_changes_only_with_what_schedule_uses():
    def source(*stops, **fields):
        return schedule_source(make_itinerary(itinerary_day(2, *stops, **fields)), SETTINGS.trip_days()[1])

    a, b = visit_stop("pid-a"), visit_stop("pid-b")
    before = source(a, meal_stop("lunch", "1"), b)

    # 할 일, 시간을 정한 쪽, 식당을 고른 쪽, AI가 짐작한 식사 시각, 동선에서 뺀 곳은 시간표를 바꾸지 않는다
    assert source(
        a.model_copy(update={"planned_activity": "산책해요"}), meal_stop("lunch", "1", chosen=False, planned_start="12:00"),
        visit_stop("pid-b", source="user"),
        excluded=[ExcludedStop(place=visit_stop("pid-out"), reason="시간이 부족해요")], route_failure="실패했어요",
    ) == before
    # 순서, 머무는 시간, 식당, 끼니가 바뀌면 다르다
    for stops in (
        (b, meal_stop("lunch", "1"), a),
        (visit_stop("pid-a", minutes=90), meal_stop("lunch", "1"), b),
        (a, meal_stop("lunch", "2"), b),
        (a, meal_stop("dinner", "1"), b),
        (a, b),
    ):
        assert source(*stops) != before


def test_schedule_source_uses_times_and_anchors_of_each_day():
    itinerary = make_itinerary()

    sources = [schedule_source(itinerary, trip_day) for trip_day in SETTINGS.trip_days()]

    assert [(item.start_place_id, item.end_place_id, item.start_at.hour, item.end_by.hour) for item in sources] == [
        ("pid-kix", "pid-hotel", 11, 21), ("pid-hotel", "pid-hotel", 9, 21), ("pid-hotel", "pid-itm", 9, 18),
    ]
