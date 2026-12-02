"""음식점 후보 조회와 식사 판정(B와 후보 조회 API 공용)."""

from datetime import date

import pytest

from backend.services.restaurant_candidates import (
    build_opening_intervals,
    judge_meal_fit,
    load_restaurant_details,
)
from tests.fakes import FakeRestaurants

# 금요일. Google·DB 요일 번호는 5, 전날(목요일)은 4
FRIDAY = date(2027, 1, 15)


def hours(day_of_week: int, open_time: str, close_time: str, offset: int = 0) -> dict:
    return {
        "day_of_week": day_of_week,
        "open_time": open_time,
        "close_time": close_time,
        "close_day_offset": offset,
    }


def test_opening_intervals_are_unknown_without_day_status():
    assert build_opening_intervals(None, [hours(5, "11:00:00", "14:00:00")], FRIDAY) is None
    assert build_opening_intervals("unknown", [], FRIDAY) is None


def test_opening_intervals_keep_break_time_and_merge_overlaps():
    rows = [
        hours(5, "11:00:00", "14:00:00"),
        hours(5, "13:30:00", "15:00:00"),
        hours(5, "17:00:00", "21:00:00"),
    ]

    assert build_opening_intervals("open", rows, FRIDAY) == [(660, 900), (1020, 1260)]


def test_opening_intervals_include_previous_day_after_midnight_even_if_closed():
    # 목요일 18:00 ~ 금요일 02:00 영업, 금요일 당일 시작 구간은 없음
    rows = [hours(4, "18:00:00", "02:00:00", offset=1)]

    assert build_opening_intervals("closed", rows, FRIDAY) == [(0, 120)]


def test_opening_intervals_ignore_previous_day_closing_before_midnight():
    assert build_opening_intervals("open", [hours(4, "11:00:00", "22:00:00")], FRIDAY) == []


@pytest.mark.parametrize(
    ("intervals", "start", "end", "expected"),
    [
        # 11:00~15:00, 17:00~21:00 영업
        ([(660, 900), (1020, 1260)], 720, 810, "open"),
        # 식사가 끝나는 시각까지 영업하면 식사 가능(경계 포함)
        ([(660, 900), (1020, 1260)], 810, 900, "open"),
        # 브레이크 타임에 걸침
        ([(660, 900), (1020, 1260)], 870, 960, "closed"),
        # 그날 영업 구간 없음
        ([], 720, 810, "closed"),
        # 영업시간 미확인
        (None, 720, 810, "unknown"),
    ],
)
def test_judge_meal_fit(intervals, start, end, expected):
    assert judge_meal_fit(intervals, start, end) == expected


def test_load_restaurant_details_without_date_leaves_hours_unknown():
    restaurants = FakeRestaurants()
    rows = restaurants.find_meal_restaurants_within_radius(34.7, 135.5, 1000, [])

    details = load_restaurant_details(restaurants, rows, None)

    assert [item.opening_intervals for item in details.values()] == [None, None, None]
    # 날짜를 정하지 않은 직접 일정은 영업 정보를 조회하지 않는다
    assert restaurants.hour_queries == []
