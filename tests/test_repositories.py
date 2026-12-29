"""Supabase 저장소 통합 테스트(실제 DB 읽기. 사진 표와 영업시간 표 쓰기 테스트는 넣은 행을 지운다).

기본 실행에서는 제외되며 `uv run pytest -m integration`으로 실행한다.
"""

from collections import Counter
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import pytest
from sqlalchemy import text

from backend.config import get_settings
from backend.models.place_photos import PlacePhotoRecord
from backend.repositories.airports import AirportRepository
from backend.repositories.db import create_db_engine
from backend.repositories.place_opening_hours import PlaceOpeningHoursRepository
from backend.repositories.place_photos import PlacePhotoRepository
from backend.repositories.restaurants import RestaurantRepository
from backend.rules import EXCLUDED_MEAL_BAR_LABELS

pytestmark = pytest.mark.integration

# 도톤보리 부근
DOTONBORI = (34.6687, 135.5013)


@pytest.fixture(scope="module")
def engine():
    database_url = get_settings().database_url
    if not database_url:
        pytest.skip("DATABASE_URL이 없어 DB 테스트를 건너뜁니다.")
    return create_db_engine(database_url)


def photo_url(path: str) -> str:
    # 사진 서비스 대신 사진 경로로 공개 주소를 만든다
    return f"https://photos.test/{path}"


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

    rows = repository.find_restaurants_within_radius(*DOTONBORI, 500, "meal")

    assert rows
    distances = [row["distance_m"] for row in rows]
    assert distances == sorted(distances)
    assert max(distances) <= 500
    assert all(row["label"] not in EXCLUDED_MEAL_BAR_LABELS for row in rows)
    # 지도 그림을 고르는 음식 종류가 모든 후보에 있다
    assert all(row["category"] for row in rows)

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

    # 큰 범위 세 가지로 나뉘고, 범위별 합과 도도부현별 합, 음식 종류별 합이 같다
    assert set(counts.scope_counts) == {"식당", "이자카야·바", "카페·디저트"}
    assert sum(counts.scope_counts.values()) == sum(counts.prefecture_counts.values())
    assert sum(counts.scope_counts.values()) == sum(counts.category_counts.values())
    assert counts.prefecture_counts["Osaka"] > 0
    assert counts.category_counts["라멘"] > 0


def test_region_restaurants_match_restaurant_detail(engine):
    repository = RestaurantRepository(engine)

    restaurants = repository.list_region_restaurants("Osaka", photo_url)

    # 후기 수는 평가별 수의 합이고, 게시글 수에는 평가가 없는 글도 들어간다
    assert restaurants
    assert all(item.review_count == sum(item.sentiment_counts.values()) <= item.post_count for item in restaurants)
    assert repository.list_region_restaurants("Nowhere", photo_url) == []
    # 둘러보기 식당의 사진은 모두 받아 두었다. 목록에는 작은 사진 주소가 들어간다
    assert all(
        item.photo_url is not None
        and item.photo_url.startswith("https://photos.test/")
        and item.photo_url.endswith("/small.jpg")
        for item in restaurants
    )

    # 식당 정보의 게시글은 목록의 게시글·후기 수와 맞고, 최신 글(글 번호가 큰 글)이 먼저다
    item = max(restaurants, key=lambda restaurant: restaurant.post_count)
    detail = repository.get_restaurant_detail(int(item.restaurant_id), photo_url)
    # 식당 정보에는 같은 사진의 큰 사진과 출처가 들어간다
    assert detail.photo.small_url == item.photo_url
    assert detail.photo.large_url == item.photo_url.replace("/small.jpg", "/large.jpg")
    assert detail.photo.author_name and detail.photo.google_maps_uri
    assert (detail.name, detail.prefecture, detail.category) == (item.name, "Osaka", item.category)
    # 사진은 식당의 Google 장소 ID로 저장해 둔 것이다
    assert detail.google_place_id and f"/{detail.google_place_id}/" in detail.photo.small_url
    assert len(detail.posts) == item.post_count
    assert sum(post.sentiment is not None for post in detail.posts) == item.review_count
    # 후기에는 다듬은 문장이 있고, 평가가 없는 글에는 문장이 없다
    assert all((post.sentiment is None) == (post.text is None) for post in detail.posts)
    assert all(post.text.endswith("후기예요.") for post in detail.posts if post.text)
    post_numbers = [int(parse_qs(urlparse(post.post_url).query)["no"][0]) for post in detail.posts]
    assert post_numbers == sorted(post_numbers, reverse=True)
    assert [day.day_of_week for day in detail.opening_hours] == sorted(day.day_of_week for day in detail.opening_hours)


def test_nation_restaurants_are_every_region_list(engine):
    repository = RestaurantRepository(engine)

    restaurants = repository.list_region_restaurants(None, photo_url)

    # 도도부현을 주지 않으면 전국이고, 도도부현별 곳 수와 그 도도부현 목록의 값이 그대로다
    counts = Counter(item.prefecture for item in restaurants)
    assert counts == repository.count_by_region().prefecture_counts
    hyogo = [item for item in restaurants if item.prefecture == "Hyogo"]
    assert hyogo == repository.list_region_restaurants("Hyogo", photo_url)
    assert {"Kobe", "Himeji"} <= {item.city for item in hyogo}


def test_map_restaurants_are_every_browse_restaurant(engine):
    repository = RestaurantRepository(engine)

    restaurants = repository.list_map_restaurants()

    # 식당 둘러보기의 모든 도도부현 식당이고, 지역 목록과 이름·종류·자리가 같다
    assert len(restaurants) == sum(repository.count_by_region().prefecture_counts.values())
    osaka = {item.restaurant_id: item for item in repository.list_region_restaurants("Osaka", photo_url)}
    on_map = {item.restaurant_id: item for item in restaurants if item.restaurant_id in osaka}
    assert on_map.keys() == osaka.keys()
    assert all(
        (on_map[key].name, on_map[key].scope, on_map[key].category, on_map[key].latitude, on_map[key].longitude)
        == (item.name, item.scope, item.category, item.latitude, item.longitude)
        for key, item in osaka.items()
    )


def test_restaurants_are_found_by_place_id(engine):
    repository = RestaurantRepository(engine)
    osaka = repository.list_region_restaurants("Osaka", photo_url)
    reviewed = next(item for item in osaka if item.review_count > 1)
    unreviewed = next(item for item in osaka if item.review_count == 0)
    details = [repository.get_restaurant_detail(int(item.restaurant_id), photo_url) for item in (reviewed, unreviewed)]
    with engine.connect() as conn:
        closed_place_id = conn.execute(
            text("select google_place_id from public.restaurants where business_status <> 'OPERATIONAL' limit 1")
        ).scalar_one()

    matches = repository.fetch_restaurants_by_place_ids(
        [*(detail.google_place_id for detail in details), closed_place_id, "모르는 장소"]
    )

    # 식당 둘러보기에 나오는 식당만 찾고, 이름·자리·후기 수가 지역 목록과 같다. 게시글만 있는 식당은 후기가 0이다
    found = {match.google_place_id: match for match in matches}
    assert found.keys() == {detail.google_place_id for detail in details}
    for item, detail in zip((reviewed, unreviewed), details, strict=True):
        match = found[detail.google_place_id]
        assert (match.restaurant_id, match.name, match.scope, match.category, match.latitude, match.longitude) == (
            item.restaurant_id, item.name, item.scope, item.category, item.latitude, item.longitude,
        )
        assert (match.address, match.review_count) == (detail.address, item.review_count)


def test_review_samples_pick_one_review_per_restaurant_at_random(engine):
    repository = RestaurantRepository(engine)

    samples = repository.pick_review_samples(12)

    # 식당마다 하나씩, 다듬은 문장이 있는 만족·보통 후기만 고른다
    assert len(samples) == 12
    assert len({sample.restaurant_id for sample in samples}) == 12
    assert {sample.sentiment for sample in samples} <= {"만족", "보통"}
    assert all(sample.text.endswith("후기예요.") for sample in samples)
    # 부를 때마다 다르게 고른다
    again = repository.pick_review_samples(12)
    assert [sample.restaurant_id for sample in again] != [sample.restaurant_id for sample in samples]


def test_every_review_has_review_text(engine):
    # 후기 다듬기 스크립트를 돌린 뒤에는 문장이 비어 있는 후기가 없다. 후기가 늘어나면 스크립트를 다시 돌린다
    assert RestaurantRepository(engine).list_reviews_to_polish() == []


def test_restaurant_detail_skips_closed_restaurant(engine):
    with engine.connect() as conn:
        closed_id = conn.execute(
            text("select restaurant_id from public.restaurants where business_status <> 'OPERATIONAL' limit 1")
        ).scalar_one()

    assert RestaurantRepository(engine).get_restaurant_detail(closed_id, photo_url) is None


def test_place_photo_repository_finds_and_saves(engine):
    repository = PlacePhotoRepository(engine)
    with engine.connect() as conn:
        stored_id = conn.execute(
            text("select place_id from public.place_photos where small_path is not null limit 1")
        ).scalar_one()

    found = repository.find([stored_id, f"test-missing-{uuid4()}"])

    # 표에 없는 장소는 빠진다
    assert list(found) == [stored_id]
    assert (found[stored_id].small_path, found[stored_id].large_path) == (
        f"{stored_id}/small.jpg",
        f"{stored_id}/large.jpg",
    )

    # 새 장소는 넣고, 이미 있는 장소는 그대로 둔다. 테스트가 넣은 행은 지운다
    test_id = f"test-{uuid4()}"
    try:
        repository.save(PlacePhotoRecord(place_id=test_id))
        repository.save(PlacePhotoRecord(place_id=test_id, small_path="x/small.jpg", large_path="x/large.jpg"))
        assert repository.find([test_id]) == {test_id: PlacePhotoRecord(place_id=test_id)}
    finally:
        with engine.begin() as conn:
            conn.execute(text("delete from public.place_photos where place_id = :place_id"), {"place_id": test_id})


def test_place_opening_hours_are_saved_expired_and_overwritten(engine):
    repository = PlaceOpeningHoursRepository(engine)
    museum, street = f"test-museum-{uuid4()}", f"test-street-{uuid4()}"
    closed_monday = {"weekdayDescriptions": ["월요일: 휴무"]}
    always_open = {"weekdayDescriptions": ["월요일: 24시간 영업"]}
    try:
        # 영업시간이 없는 거리도 빈 값으로 남고, 표에 없는 장소는 빠진다
        repository.save({museum: closed_monday, street: {}})
        assert repository.find([museum, street, f"test-missing-{uuid4()}"]) == {museum: closed_monday, street: {}}

        # 조회한 지 30일이 지난 곳은 읽지 않고, 다시 조회해 저장하면 덮어쓰고 다시 읽힌다
        with engine.begin() as conn:
            conn.execute(
                text(
                    "update public.place_opening_hours set fetched_at = now() - interval '31 days' "
                    "where place_id = :place_id"
                ),
                {"place_id": museum},
            )
        assert repository.find([museum, street]) == {street: {}}
        repository.save({museum: always_open})
        assert repository.find([museum, street]) == {museum: always_open, street: {}}
    finally:
        with engine.begin() as conn:
            conn.execute(
                text("delete from public.place_opening_hours where place_id = any(:place_ids)"),
                {"place_ids": [museum, street]},
            )


def test_restaurant_candidate_groups_split_by_category(engine):
    repository = RestaurantRepository(engine)
    cafe_categories = {"카페", "디저트", "빵", "화과자"}

    meal = repository.find_restaurants_within_radius(*DOTONBORI, 1000, "meal")
    restaurant = repository.find_restaurants_within_radius(*DOTONBORI, 1000, "restaurant")
    cafe = repository.find_restaurants_within_radius(*DOTONBORI, 1000, "cafe")

    # 식사 후보에는 카페·디저트가 없고, 바는 술 위주의 label만 빠진다
    assert meal and not any(row["category"] in cafe_categories for row in meal)
    assert any(row["category"] == "바" for row in meal)
    # 직접 일정의 주변 식당은 식사 후보에 술 위주의 바까지 더한 것이다(카페·디저트는 없다)
    meal_ids = {row["restaurant_id"] for row in meal}
    assert meal_ids <= {row["restaurant_id"] for row in restaurant}
    assert all(row["category"] == "바" for row in restaurant if row["restaurant_id"] not in meal_ids)
    # 주변 카페는 카페·디저트 범위만 있다
    assert cafe and {row["category"] for row in cafe} <= cafe_categories


def test_candidate_visit_stats_match_region_list(engine):
    repository = RestaurantRepository(engine)

    def photo_url(path: str) -> str:
        return f"https://photos.test/{path}"

    restaurant_ids = [str(row["restaurant_id"]) for row in repository.find_restaurants_within_radius(*DOTONBORI, 300, "restaurant")]
    stats = repository.fetch_visit_stats(restaurant_ids, photo_url)
    region = {item.restaurant_id: item for item in repository.list_region_restaurants("Osaka", photo_url)}

    # 음식점 후보의 게시글·후기 수와 사진은 식당 둘러보기 목록과 같은 값이다
    assert restaurant_ids and set(stats) == set(restaurant_ids)
    for restaurant_id in restaurant_ids:
        item = region[restaurant_id]
        assert stats[restaurant_id] == {
            "post_count": item.post_count,
            "review_count": item.review_count,
            "sentiment_counts": item.sentiment_counts,
            "photo_url": item.photo_url,
        }
    assert repository.fetch_visit_stats([], photo_url) == {}


def test_fetch_restaurants_by_id_matches_radius_rows(engine):
    repository = RestaurantRepository(engine)
    rows = repository.find_restaurants_within_radius(*DOTONBORI, 300, "meal")[:3]

    # 없는 ID는 결과에서 빠진다
    fetched = repository.fetch_restaurants([row["restaurant_id"] for row in rows] + ["999999999"])

    expected = sorted(
        ({key: value for key, value in row.items() if key != "distance_m"} for row in rows),
        key=lambda row: int(row["restaurant_id"]),
    )
    assert fetched == expected
