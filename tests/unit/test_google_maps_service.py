"""
GoogleMapsService 단위 테스트 (에러 케이스 중심)
Mock을 사용해 실제 API 호출 없이 테스트
"""
from unittest.mock import MagicMock

import pytest

from chatbot.domain.models import GoogleMapsError, LatLng, TravelMode
from chatbot.services.google_maps.service import GoogleMapsService


@pytest.fixture
def mock_googlemaps_client():
    """Mock Google Maps 클라이언트"""
    return MagicMock()


@pytest.fixture
def google_maps_service(mock_googlemaps_client):
    """테스트용 GoogleMapsService 인스턴스"""
    return GoogleMapsService(
        client=mock_googlemaps_client,
        default_language="ja",
        region="jp",
        places_limit=5,
    )


class TestSearchPlace:
    """search_place 메서드 테스트"""

    def test_empty_query_raises_value_error(self, google_maps_service):
        """빈 쿼리는 ValueError 발생"""
        with pytest.raises(ValueError, match="query is required"):
            google_maps_service.search_place("")

    def test_whitespace_query_raises_value_error(self, google_maps_service):
        """공백만 있는 쿼리는 ValueError 발생"""
        with pytest.raises(ValueError, match="query is required"):
            google_maps_service.search_place("   ")

    def test_no_candidates_raises_google_maps_error(self, google_maps_service, mock_googlemaps_client):
        """검색 결과 없음 → GoogleMapsError 발생"""
        mock_googlemaps_client.find_place.return_value = {"candidates": []}

        with pytest.raises(GoogleMapsError, match="No candidates found"):
            google_maps_service.search_place("존재하지않는장소xyz123")

    def test_missing_required_fields_raises_google_maps_error(self, google_maps_service, mock_googlemaps_client):
        """필수 필드 누락 → GoogleMapsError 발생"""
        mock_googlemaps_client.find_place.return_value = {
            "candidates": [{"place_id": "test_id"}]
        }
        # place 응답에서 필수 필드 누락
        mock_googlemaps_client.place.return_value = {
            "result": {"name": "", "place_id": "", "geometry": {}}
        }

        with pytest.raises(GoogleMapsError, match="missing required fields"):
            google_maps_service.search_place("테스트")


class TestGetTravelTime:
    """get_travel_time 메서드 테스트"""

    def test_empty_directions_raises_google_maps_error(self, google_maps_service, mock_googlemaps_client):
        """빈 directions 응답 → GoogleMapsError 발생"""
        mock_googlemaps_client.directions.return_value = []

        with pytest.raises(GoogleMapsError, match="Failed to compute travel time"):
            google_maps_service.get_travel_time("test_origin", "test_destination", TravelMode.walking)

    def test_missing_legs_raises_google_maps_error(self, google_maps_service, mock_googlemaps_client):
        """legs 누락 → GoogleMapsError 발생"""
        mock_googlemaps_client.directions.return_value = [{"legs": []}]

        with pytest.raises(GoogleMapsError, match="Failed to compute travel time"):
            google_maps_service.get_travel_time("test_origin", "test_destination", TravelMode.driving)

    def test_successful_travel_time(self, google_maps_service, mock_googlemaps_client):
        """정상적인 이동 시간 계산"""
        mock_googlemaps_client.directions.return_value = [
            {
                "legs": [
                    {
                        "duration": {"value": 1800},  # 30분
                        "distance": {"value": 5000},  # 5km
                    }
                ]
            }
        ]

        travel_time = google_maps_service.get_travel_time("test_origin", "test_destination", TravelMode.walking)

        assert travel_time.duration_sec == 1800
        assert travel_time.distance_m == 5000
        assert travel_time.mode == TravelMode.walking


class TestGetTravelTimeMatrix:
    """get_travel_time_matrix 메서드 테스트"""

    def test_empty_origins_raises_value_error(self, google_maps_service):
        """빈 origins → ValueError 발생"""
        with pytest.raises(ValueError, match="origins and destinations are required"):
            google_maps_service.get_travel_time_matrix([], ["test_destination"], TravelMode.driving)

    def test_empty_destinations_raises_value_error(self, google_maps_service):
        """빈 destinations → ValueError 발생"""
        with pytest.raises(ValueError, match="origins and destinations are required"):
            google_maps_service.get_travel_time_matrix(["test_origin"], [], TravelMode.driving)

    def test_successful_matrix(self, google_maps_service, mock_googlemaps_client):
        """정상적인 매트릭스 계산"""
        mock_googlemaps_client.distance_matrix.return_value = {
            "rows": [
                {
                    "elements": [
                        {"status": "OK", "duration": {"value": 600}, "distance": {"value": 2000}},
                        {"status": "OK", "duration": {"value": 900}, "distance": {"value": 3000}},
                    ]
                }
            ]
        }

        travel_time_matrix = google_maps_service.get_travel_time_matrix(
            origins=["test_origin_1"],
            destinations=["test_destination_1", "test_destination_2"],
            mode=TravelMode.driving,
        )

        assert len(travel_time_matrix.items) == 1
        assert len(travel_time_matrix.items[0]) == 2
        assert travel_time_matrix.items[0][0].duration_sec == 600
        assert travel_time_matrix.items[0][1].duration_sec == 900

    def test_partial_failure_in_matrix(self, google_maps_service, mock_googlemaps_client):
        """일부 경로 실패 시 None 반환"""
        mock_googlemaps_client.distance_matrix.return_value = {
            "rows": [
                {
                    "elements": [
                        {"status": "OK", "duration": {"value": 600}, "distance": {"value": 2000}},
                        {"status": "ZERO_RESULTS"},  # 경로 없음
                    ]
                }
            ]
        }

        travel_time_matrix = google_maps_service.get_travel_time_matrix(
            origins=["test_origin_1"],
            destinations=["test_destination_1", "test_destination_2"],
            mode=TravelMode.walking,
        )

        assert travel_time_matrix.items[0][0] is not None
        assert travel_time_matrix.items[0][0].duration_sec == 600
        assert travel_time_matrix.items[0][1] is None  # 실패한 경로는 None


class TestSearchNearbyPlaces:
    """search_nearby_places 메서드 테스트"""

    def test_empty_results_returns_empty_list(self, google_maps_service, mock_googlemaps_client):
        """검색 결과 없음 → 빈 리스트 반환 (예외 없음)"""
        mock_googlemaps_client.places_nearby.return_value = {"results": []}

        location = LatLng(lat=35.6812, lng=139.7671)
        result = google_maps_service.search_nearby_places(
            location=location,
            place_type="train_station",
            radius=500,
            limit=5,
        )

        assert result == []
        mock_googlemaps_client.places_nearby.assert_called_once()

    def test_returns_up_to_limit(self, google_maps_service, mock_googlemaps_client):
        """결과가 limit개까지 반환됨"""
        mock_googlemaps_client.places_nearby.return_value = {
            "results": [
                {
                    "name": f"Station {i}",
                    "place_id": f"place_id_{i}",
                    "geometry": {"location": {"lat": 35.68 + i * 0.001, "lng": 139.76}},
                    "vicinity": "Tokyo",
                }
                for i in range(7)
            ]
        }

        location = LatLng(lat=35.6812, lng=139.7671)
        result = google_maps_service.search_nearby_places(
            location=location,
            place_type="subway_station",
            radius=500,
            limit=5,
        )

        assert len(result) == 5
        assert result[0].name == "Station 0"
        assert result[0].place_id == "place_id_0"
        assert result[4].name == "Station 4"

    def test_invalid_items_skipped(self, google_maps_service, mock_googlemaps_client):
        """geometry/location 누락 등 유효하지 않은 항목은 건너뛰고 유효한 것만 반환"""
        mock_googlemaps_client.places_nearby.return_value = {
            "results": [
                {"name": "Valid", "place_id": "id1", "geometry": {"location": {"lat": 35.68, "lng": 139.76}}, "vicinity": "A"},
                {"name": "No geometry", "place_id": "id2"},  # geometry 없음 → 스킵
                {"name": "Valid2", "place_id": "id3", "geometry": {"location": {"lat": 35.681, "lng": 139.761}}, "vicinity": "B"},
            ]
        }

        location = LatLng(lat=35.6812, lng=139.7671)
        result = google_maps_service.search_nearby_places(
            location=location,
            place_type="bus_station",
            radius=500,
            limit=5,
        )

        assert len(result) == 2
        assert result[0].place_id == "id1"
        assert result[1].place_id == "id3"
