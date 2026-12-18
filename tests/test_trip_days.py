"""날짜별 활동 가능 시간과 이동만 하는 날, 그날 넣을 끼니 판정."""

from datetime import date, datetime, time

import pytest

from backend.models.trip_days import build_trip_days, required_meals
from backend.rules import MEAL_MINUTES


def trip_days(entry: datetime, departure: datetime, meal_minutes: int = 90):
    # 하루 활동 시간은 기본값(09:00~21:00), 식사는 '널널'(90분)
    return build_trip_days(
        entry.date(), entry.time(), departure.date(), departure.time(), time(9, 0), time(21, 0), meal_minutes,
    )


def test_airport_days_use_airport_margins():
    # 10:00 입국은 11:00 공항 출발, 22:00 출국은 20:00 공항 도착 마감
    days = trip_days(datetime(2027, 1, 15, 10, 0), datetime(2027, 1, 17, 22, 0))

    assert [(day.day, day.travel_date, day.start_at, day.end_by, day.move_only) for day in days] == [
        (1, date(2027, 1, 15), datetime(2027, 1, 15, 11, 0), datetime(2027, 1, 15, 21, 0), False),
        (2, date(2027, 1, 16), datetime(2027, 1, 16, 9, 0), datetime(2027, 1, 16, 21, 0), False),
        (3, date(2027, 1, 17), datetime(2027, 1, 17, 9, 0), datetime(2027, 1, 17, 20, 0), False),
    ]


@pytest.mark.parametrize(
    ("entry", "departure", "expected"),
    [
        # 20:00 입국은 공항 출발이 하루 종료와 같은 21:00라 이동만, 19:50 입국은 10분 활동 가능
        (datetime(2027, 1, 15, 20, 0), datetime(2027, 1, 17, 22, 0), [True, False, False]),
        (datetime(2027, 1, 15, 19, 50), datetime(2027, 1, 17, 22, 0), [False, False, False]),
        # 11:00 출국은 공항 도착 마감이 하루 시작과 같은 09:00라 이동만, 11:10 출국은 10분 활동 가능
        (datetime(2027, 1, 15, 10, 0), datetime(2027, 1, 17, 11, 0), [False, False, True]),
        (datetime(2027, 1, 15, 10, 0), datetime(2027, 1, 17, 11, 10), [False, False, False]),
    ],
)
def test_move_only_boundaries(entry, departure, expected):
    assert [day.move_only for day in trip_days(entry, departure)] == expected


def test_airport_margins_crossing_midnight():
    # 23:30 입국은 다음 날 00:30 공항 출발, 01:00 출국은 전날 23:00 공항 도착 마감
    days = trip_days(datetime(2027, 1, 15, 23, 30), datetime(2027, 1, 18, 1, 0))

    assert [day.move_only for day in days] == [True, False, False, True]
    assert days[0].start_at == datetime(2027, 1, 16, 0, 30)
    assert days[-1].end_by == datetime(2027, 1, 17, 23, 0)


def test_day_trip_uses_both_airport_margins():
    days = trip_days(datetime(2027, 1, 15, 8, 0), datetime(2027, 1, 15, 22, 0))

    assert [(day.start_at, day.end_by, day.move_only) for day in days] == [
        (datetime(2027, 1, 15, 9, 0), datetime(2027, 1, 15, 20, 0), False),
    ]


def meals_between(start_at: time, end_by: time, end_is_strict: bool = False, pace: str = "널널") -> list[str]:
    day = date(2027, 1, 15)
    return required_meals(
        datetime.combine(day, start_at), datetime.combine(day, end_by), end_is_strict, MEAL_MINUTES[pace],
    )


@pytest.mark.parametrize(
    ("start_at", "end_by", "expected"),
    [
        (time(9, 0), time(21, 0), ["lunch", "dinner"]),
        # 점심 시작 허용 시간대(11:00~13:00) 끝인 13:00 시작까지 점심 포함
        (time(13, 0), time(21, 0), ["lunch", "dinner"]),
        (time(13, 10), time(21, 0), ["dinner"]),
        # 저녁 시작 허용 시간대(17:00~19:00)와 겹치지 않으면 저녁 제외
        (time(9, 0), time(16, 50), ["lunch"]),
        (time(19, 30), time(21, 0), []),
    ],
)
def test_required_meals_follow_meal_start_windows(start_at, end_by, expected):
    assert meals_between(start_at, end_by) == expected


@pytest.mark.parametrize(
    ("end_by", "pace", "expected"),
    [
        # 13:00 출국(11:00 공항 도착 마감)은 가장 이른 11:00에 점심을 시작해도 마감 뒤에 끝나 끼니가 없다
        (time(11, 0), "빼곡", []),
        # 14:00 출국(12:00 마감)은 빼곡(60분)이면 점심이 마감에 맞춰 끝나고, 널널(90분)이면 마감을 넘긴다
        (time(12, 0), "빼곡", ["lunch"]),
        (time(12, 0), "널널", []),
        # 20:00 출국(18:00 마감)은 17:00 저녁이 빼곡이면 마감에 맞춰 끝나고, 널널이면 마감을 넘긴다
        (time(18, 0), "빼곡", ["lunch", "dinner"]),
        (time(18, 0), "널널", ["lunch"]),
    ],
)
def test_required_meals_on_departure_day_end_before_deadline(end_by, pace, expected):
    assert meals_between(time(9, 0), end_by, end_is_strict=True, pace=pace) == expected


def test_trip_days_carry_meals_and_move_only_day_has_none():
    # 21:00 입국이라 1일차는 이동만 하고, 20:00 출국(18:00 마감)이라 3일차 저녁은 빼곡(60분)일 때만 먹을 수 있다
    entry, departure = datetime(2027, 1, 15, 21, 0), datetime(2027, 1, 17, 20, 0)

    assert [day.meals for day in trip_days(entry, departure, 60)] == [[], ["lunch", "dinner"], ["lunch", "dinner"]]
    assert [day.meals for day in trip_days(entry, departure, 90)] == [[], ["lunch", "dinner"], ["lunch"]]
