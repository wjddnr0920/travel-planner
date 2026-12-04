"""Supabase 저장소 통합 테스트(실제 DB 읽기).

기본 실행에서는 제외되며 `uv run pytest -m integration`으로 실행한다.
"""

import pytest

from backend.config import get_settings
from backend.repositories.airports import AirportRepository
from backend.repositories.db import create_db_engine
from backend.repositories.restaurants import RestaurantRepository
from backend.rules import EXCLUDED_RESTAURANT_LABELS

pytestmark = pytest.mark.integration

# 도톤보리 부근
DOTONBORI = (34.6687, 135.5013)


@pytest.fixture(scope="module")
def engine():
    database_url = get_settings().database_url
    if not database_url:
        pytest.skip("DATABASE_URL이 없어 DB 테스트를 건너뜁니다.")
    return create_db_engine(database_url)


def test_airport_candidates_are_sorted_by_code(engine):
    codes = [airport.airport_code for airport in AirportRepository(engine).list_candidates()]

    assert "KIX" in codes
    assert codes == sorted(codes)


def test_airport_directory_has_every_airport_with_airlines(engine):
    repository = AirportRepository(engine)

    directory = repository.list_directory()

    # 공항마다 한 줄이고, 간사이공항에는 취항 항공사가 있다
    assert sorted(item.airport_code for item in directory) == [
        airport.airport_code for airport in repository.list_candidates()
    ]
    kix = next(item for item in directory if item.airport_code == "KIX")
    assert kix.airlines == sorted(set(kix.airlines))
    assert kix.airlines


def test_restaurants_within_radius_and_opening_hours(engine):
    repository = RestaurantRepository(engine)

    rows = repository.find_meal_restaurants_within_radius(*DOTONBORI, 500, EXCLUDED_RESTAURANT_LABELS)

    assert rows
    distances = [row["distance_m"] for row in rows]
    assert distances == sorted(distances)
    assert max(distances) <= 500
    assert all(row["label"] not in EXCLUDED_RESTAURANT_LABELS for row in rows)

    restaurant_ids = [str(row["restaurant_id"]) for row in rows]
    statuses = repository.fetch_business_day_statuses(restaurant_ids, 5)
    assert set(statuses.values()) <= {"open", "closed", "unknown"}

    hours = repository.fetch_opening_hours(restaurant_ids, [4, 5])
    for hour_rows in hours.values():
        for row in hour_rows:
            assert row["day_of_week"] in (4, 5)
            # v5의 영업 구간 변환이 받는 "HH:MM:SS" 문자열
            assert len(row["open_time"]) == 8
            assert len(row["close_time"]) == 8


def test_restaurant_counts_by_region(engine):
    counts = RestaurantRepository(engine).count_by_region()

    # 큰 범위 세 가지로 나뉘고, 범위별 합과 도도부현별 합이 같다
    assert set(counts.scope_counts) == {"식당", "이자카야·바", "카페·디저트"}
    assert sum(counts.scope_counts.values()) == sum(counts.prefecture_counts.values())
    assert counts.prefecture_counts["Osaka"] > 0


def test_fetch_restaurants_by_id_matches_radius_rows(engine):
    repository = RestaurantRepository(engine)
    rows = repository.find_meal_restaurants_within_radius(*DOTONBORI, 300, EXCLUDED_RESTAURANT_LABELS)[:3]

    # 없는 ID는 결과에서 빠진다
    fetched = repository.fetch_restaurants([row["restaurant_id"] for row in rows] + ["999999999"])

    expected = sorted(
        ({key: value for key, value in row.items() if key != "distance_m"} for row in rows),
        key=lambda row: int(row["restaurant_id"]),
    )
    assert fetched == expected
