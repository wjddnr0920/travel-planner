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


def _has_api_key() -> bool:
    """Google Maps API 키 존재 여부 확인"""
    return bool(os.getenv("GOOGLE_MAPS_API_KEY"))


@pytest.fixture
def google_maps_service():
    """Google Maps 서비스 인스턴스 fixture"""
    settings = get_settings()
    googlemaps_client = get_googlemaps_client(settings.GOOGLE_MAPS_API_KEY)
    return GoogleMapsService(
        client=googlemaps_client,
        default_language=settings.GOOGLE_DEFAULT_LANGUAGE,
        region=settings.GOOGLE_DEFAULT_REGION,
        places_limit=settings.GOOGLE_PLACES_LIMIT,
    )


@pytest.mark.skipif(not _has_api_key(), reason="GOOGLE_MAPS_API_KEY not set")
def test_live_place_search_tokyo_station(google_maps_service):
    """장소 검색: 도쿄역"""
    places = google_maps_service.search_place(TOKYO_STATION)
    print(places)
    assert len(places) == 1
    assert places[0].place_id
    assert places[0].name
    assert places[0].location


@pytest.mark.skipif(not _has_api_key(), reason="GOOGLE_MAPS_API_KEY not set")
def test_live_travel_time_tokyo_to_shinjuku_walk_drive(google_maps_service):
    """Directions API: 도쿄역 → 신주쿠역 도보/차량"""
    walking_time = google_maps_service.get_travel_time(
        TOKYO_STATION_PLACE_ID, SHINJUKU_STATION_PLACE_ID, mode=TravelMode.walking
    )
    driving_time = google_maps_service.get_travel_time(
        TOKYO_STATION_PLACE_ID, SHINJUKU_STATION_PLACE_ID, mode=TravelMode.driving
    )

    print("WALKING:", walking_time.model_dump())
    print("DRIVING:", driving_time.model_dump())

    assert walking_time.duration_sec > 0 and walking_time.distance_m > 0
    assert driving_time.duration_sec > 0 and driving_time.distance_m > 0
    # 도보가 차량보다 시간이 더 걸려야 함
    assert walking_time.duration_sec > driving_time.duration_sec


@pytest.mark.skipif(not _has_api_key(), reason="GOOGLE_MAPS_API_KEY not set")
def test_live_travel_time_matrix_multiple_stations(google_maps_service):
    """Distance Matrix API: 여러 역 간 이동 시간 매트릭스"""
    origin_place_ids = [TOKYO_STATION_PLACE_ID, SHINJUKU_STATION_PLACE_ID]
    destination_place_ids = [SHIBUYA_STATION_PLACE_ID]

    travel_time_matrix = google_maps_service.get_travel_time_matrix(
        origins=origin_place_ids,
        destinations=destination_place_ids,
        mode=TravelMode.driving,
    )

    print("MATRIX:", travel_time_matrix.model_dump())

    # 2개 출발지 x 1개 도착지 = 2개 결과
    assert len(travel_time_matrix.items) == 2
    assert len(travel_time_matrix.items[0]) == 1
    assert len(travel_time_matrix.items[1]) == 1

    # 모든 결과가 유효해야 함
    for travel_times_row in travel_time_matrix.items:
        for travel_time in travel_times_row:
            assert travel_time is not None
            assert travel_time.duration_sec > 0
            assert travel_time.distance_m > 0


@pytest.mark.skipif(not _has_api_key(), reason="GOOGLE_MAPS_API_KEY not set")
def test_live_travel_time_matrix_walking(google_maps_service):
    """Distance Matrix API: 도보 모드"""
    origin_place_ids = [TOKYO_STATION_PLACE_ID]
    destination_place_ids = [SHINJUKU_STATION_PLACE_ID, SHIBUYA_STATION_PLACE_ID]

    travel_time_matrix = google_maps_service.get_travel_time_matrix(
        origins=origin_place_ids,
        destinations=destination_place_ids,
        mode=TravelMode.walking,
    )

    print("WALKING MATRIX:", travel_time_matrix.model_dump())

    assert travel_time_matrix.mode == TravelMode.walking
    assert len(travel_time_matrix.items) == 1
    assert len(travel_time_matrix.items[0]) == 2

    # 도보 결과 검증
    for travel_time in travel_time_matrix.items[0]:
        assert travel_time is not None
        assert travel_time.duration_sec > 0
        assert travel_time.mode == TravelMode.walking