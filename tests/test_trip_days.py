"""날짜별 활동 가능 시간과 이동만 하는 날 판정."""

from datetime import date, datetime, time

import pytest

from backend.models.trip_days import build_trip_days


def trip_days(entry: datetime, departure: datetime):
    # 하루 활동 시간은 기본값(09:00~21:00)
    return build_trip_days(
        entry.date(), entry.time(), departure.date(), departure.time(), time(9, 0), time(21, 0),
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
