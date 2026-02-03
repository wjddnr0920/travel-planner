import os
import pytest

from chatbot.config.settings import get_settings
from chatbot.services.google_maps.client import get_googlemaps_client
from chatbot.services.google_maps.service import GoogleMapsService
from chatbot.domain.models import TravelMode
from tests.fixtures.japan_locations import (
    TOKYO_STATION,
    TOKYO_STATION_PLACE_ID,
    SHINJUKU_STATION_PLACE_ID,
    SHIBUYA_STATION_PLACE_ID,
)


pytestmark = pytest.mark.integration


def _has_key() -> bool:
    return bool(os.getenv("GOOGLE_MAPS_API_KEY"))


@pytest.fixture
def google_maps_service():
    """Google Maps 서비스 인스턴스 fixture"""
    s = get_settings()
    client = get_googlemaps_client(s.GOOGLE_MAPS_API_KEY)
    return GoogleMapsService(
        client=client,
        default_language=s.GOOGLE_DEFAULT_LANGUAGE,
        region=s.GOOGLE_DEFAULT_REGION,
        places_limit=s.GOOGLE_PLACES_LIMIT,
    )


@pytest.mark.skipif(not _has_key(), reason="GOOGLE_MAPS_API_KEY not set")
def test_live_place_search_tokyo_station(google_maps_service):
    """장소 검색: 도쿄역"""
    results = google_maps_service.search_place(TOKYO_STATION)
    print(results)
    assert len(results) == 1
    assert results[0].place_id
    assert results[0].name
    assert results[0].location


@pytest.mark.skipif(not _has_key(), reason="GOOGLE_MAPS_API_KEY not set")
def test_live_travel_time_tokyo_to_shinjuku_walk_drive(google_maps_service):
    """Directions API: 도쿄역 → 신주쿠역 도보/차량"""
    walk = google_maps_service.get_travel_time(
        TOKYO_STATION_PLACE_ID, SHINJUKU_STATION_PLACE_ID, mode=TravelMode.walking
    )
    drive = google_maps_service.get_travel_time(
        TOKYO_STATION_PLACE_ID, SHINJUKU_STATION_PLACE_ID, mode=TravelMode.driving
    )

    print("WALK:", walk.model_dump())
    print("DRIVE:", drive.model_dump())

    assert walk.duration_sec > 0 and walk.distance_m > 0
    assert drive.duration_sec > 0 and drive.distance_m > 0
    # 도보가 차량보다 시간이 더 걸려야 함
    assert walk.duration_sec > drive.duration_sec


@pytest.mark.skipif(not _has_key(), reason="GOOGLE_MAPS_API_KEY not set")
def test_live_travel_time_matrix_multiple_stations(google_maps_service):
    """Distance Matrix API: 여러 역 간 이동 시간 매트릭스"""
    origins = [TOKYO_STATION_PLACE_ID, SHINJUKU_STATION_PLACE_ID]
    destinations = [SHIBUYA_STATION_PLACE_ID]

    matrix = google_maps_service.get_travel_time_matrix(
        origins=origins,
        destinations=destinations,
        mode=TravelMode.driving,
    )

    print("MATRIX:", matrix.model_dump())

    # 2개 출발지 x 1개 도착지 = 2개 결과
    assert len(matrix.items) == 2
    assert len(matrix.items[0]) == 1
    assert len(matrix.items[1]) == 1

    # 모든 결과가 유효해야 함
    for row in matrix.items:
        for item in row:
            assert item is not None
            assert item.duration_sec > 0
            assert item.distance_m > 0


@pytest.mark.skipif(not _has_key(), reason="GOOGLE_MAPS_API_KEY not set")
def test_live_travel_time_matrix_walking(google_maps_service):
    """Distance Matrix API: 도보 모드"""
    origins = [TOKYO_STATION_PLACE_ID]
    destinations = [SHINJUKU_STATION_PLACE_ID, SHIBUYA_STATION_PLACE_ID]

    matrix = google_maps_service.get_travel_time_matrix(
        origins=origins,
        destinations=destinations,
        mode=TravelMode.walking,
    )

    print("WALKING MATRIX:", matrix.model_dump())

    assert matrix.mode == TravelMode.walking
    assert len(matrix.items) == 1
    assert len(matrix.items[0]) == 2

    # 도보 결과 검증
    for item in matrix.items[0]:
        assert item is not None
        assert item.duration_sec > 0
        assert item.mode == TravelMode.walking