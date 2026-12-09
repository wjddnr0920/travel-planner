"""음식점 후보 조회와 식사 판정(B와 후보 조회 API 공용)."""

import pytest

from backend.services.restaurant_candidates import judge_meal_fit, load_restaurant_details
from tests.fakes import FakeRestaurants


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


def test_load_restaurant_details_keeps_category():
    # 음식 종류는 지도에 찍는 그림을 고르는 데 쓴다
    restaurants = FakeRestaurants()
    rows = restaurants.find_meal_restaurants_within_radius(34.7, 135.5, 1000, [])

    details = load_restaurant_details(restaurants, rows, None)

    assert [item.category for item in details.values()] == ["라멘", "라멘", "라멘"]
