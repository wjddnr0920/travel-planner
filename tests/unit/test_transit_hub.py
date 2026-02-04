"""
TransitHubFinder 단위 테스트.
Mock GoogleMapsService.search_nearby_places로 subway/train/bus 검색·중복 제거·limit 검증.
"""
from unittest.mock import MagicMock

import pytest

from chatbot.domain.models import LatLng, PlaceCandidate
from chatbot.services.google_maps.transit_hub import TransitHubFinder


def _make_candidate(place_id: str, name: str, lat: float = 35.68, lng: float = 139.76) -> PlaceCandidate:
    return PlaceCandidate(
        name=name,
        place_id=place_id,
        location=LatLng(lat=lat, lng=lng),
        formatted_address="Tokyo",
    )


@pytest.fixture
def mock_google_maps_service():
    return MagicMock()


@pytest.fixture
def transit_hub_finder(mock_google_maps_service):
    return TransitHubFinder(
        google_maps_service=mock_google_maps_service,
        limit=5,
        default_radius=500,
    )


class TestFindNearbyStations:
    """find_nearby_stations 메서드 테스트"""

    def test_empty_all_types_returns_empty_list(self, transit_hub_finder, mock_google_maps_service):
        """세 타입 모두 결과 없음 → 빈 리스트"""
        mock_google_maps_service.search_nearby_places.return_value = []

        result = transit_hub_finder.find_nearby_stations(lat=35.68, lng=139.76)

        assert result == []
        assert mock_google_maps_service.search_nearby_places.call_count == 3

    def test_subway_only_returns_subway_results(self, transit_hub_finder, mock_google_maps_service):
        """subway_station만 결과 있을 때"""
        def side_effect(location=None, place_type=None, radius=None, limit=None, **kwargs):
            if place_type == "subway_station":
                return [_make_candidate("sub_1", "Subway A"), _make_candidate("sub_2", "Subway B")]
            return []

        mock_google_maps_service.search_nearby_places.side_effect = side_effect

        result = transit_hub_finder.find_nearby_stations(lat=35.68, lng=139.76)

        assert len(result) == 2
        assert result[0].place_id == "sub_1"
        assert result[1].place_id == "sub_2"

    def test_train_only_returns_train_results(self, transit_hub_finder, mock_google_maps_service):
        """train_station만 결과 있을 때"""
        def side_effect(location=None, place_type=None, radius=None, limit=None, **kwargs):
            if place_type == "train_station":
                return [_make_candidate("train_1", "JR Station")]
            return []

        mock_google_maps_service.search_nearby_places.side_effect = side_effect

        result = transit_hub_finder.find_nearby_stations(lat=35.68, lng=139.76)

        assert len(result) == 1
        assert result[0].place_id == "train_1"
        assert result[0].name == "JR Station"

    def test_dedupe_by_place_id(self, transit_hub_finder, mock_google_maps_service):
        """같은 place_id가 subway와 train에 둘 다 나오면 한 번만 포함"""
        same_id = "ChIJ_duplicate"
        def side_effect(location=None, place_type=None, radius=None, limit=None, **kwargs):
            if place_type == "subway_station":
                return [_make_candidate(same_id, "Subway Name")]
            if place_type == "train_station":
                return [_make_candidate(same_id, "Train Name")]  # 동일 place_id
            return []

        mock_google_maps_service.search_nearby_places.side_effect = side_effect

        result = transit_hub_finder.find_nearby_stations(lat=35.68, lng=139.76)

        assert len(result) == 1
        assert result[0].place_id == same_id
        # 먼저 나온 타입의 이름이 유지됨
        assert result[0].name == "Subway Name"

    def test_limit_five(self, transit_hub_finder, mock_google_maps_service):
        """병합 결과가 5개를 초과하면 5개만 반환"""
        def side_effect(location=None, place_type=None, radius=None, limit=None, **kwargs):
            if place_type == "subway_station":
                return [_make_candidate(f"s{i}", f"S{i}") for i in range(3)]
            if place_type == "train_station":
                return [_make_candidate(f"t{i}", f"T{i}") for i in range(3)]
            if place_type == "bus_station":
                return [_make_candidate(f"b{i}", f"B{i}") for i in range(2)]
            return []

        mock_google_maps_service.search_nearby_places.side_effect = side_effect

        result = transit_hub_finder.find_nearby_stations(lat=35.68, lng=139.76)

        assert len(result) == 5
        ids = [p.place_id for p in result]
        assert len(ids) == len(set(ids))

    def test_uses_default_radius_when_none(self, transit_hub_finder, mock_google_maps_service):
        """radius=None이면 default_radius 사용"""
        mock_google_maps_service.search_nearby_places.return_value = []

        transit_hub_finder.find_nearby_stations(lat=35.68, lng=139.76)

        for call in mock_google_maps_service.search_nearby_places.call_args_list:
            args, kwargs = call
            assert kwargs.get("radius") == 500

    def test_passes_radius_when_given(self, transit_hub_finder, mock_google_maps_service):
        """radius 인자 전달 시 해당 반경 사용"""
        mock_google_maps_service.search_nearby_places.return_value = []

        transit_hub_finder.find_nearby_stations(lat=35.68, lng=139.76, radius=1000)

        for call in mock_google_maps_service.search_nearby_places.call_args_list:
            args, kwargs = call
            assert kwargs.get("radius") == 1000
