from chatbot.domain.models import TravelMode
from chatbot.services.google_maps.mappers import (
    map_directions_to_travel_time,
    map_distance_matrix_to_matrix,
    map_nearby_place_result,
    map_place_result,
)


def test_map_place_result():
    """place API 응답을 PlaceCandidate 모델로 변환"""
    place_response = {
        "name": "東京駅",
        "place_id": "test_place_id",
        "formatted_address": "Japan, 〒100-0005 Tokyo, Chiyoda City, Marunouchi, 1 Chome−9",
        "geometry": {"location": {"lat": 35.681236, "lng": 139.767125}},
        "types": ["train_station"],
        "rating": 4.5,
    }
    place_candidate = map_place_result(place_response)
    assert place_candidate.name == "東京駅"
    assert place_candidate.place_id == "test_place_id"
    assert place_candidate.location.lat == 35.681236
    assert place_candidate.location.lng == 139.767125


def test_map_nearby_place_result():
    """places_nearby API results[] 항목을 PlaceCandidate로 변환 (vicinity 폴백)"""
    nearby_item = {
        "name": "긴테쓰나라 역",
        "place_id": "ChIJISbd0Sk6AWARRPN0GBhCDVQ",
        "geometry": {"location": {"lat": 34.6842485, "lng": 135.8275275}},
        "vicinity": "東向中町29, Nara",
        "types": ["train_station", "transit_station"],
    }
    candidate = map_nearby_place_result(nearby_item)
    assert candidate.name == "긴테쓰나라 역"
    assert candidate.place_id == "ChIJISbd0Sk6AWARRPN0GBhCDVQ"
    assert candidate.location.lat == 34.6842485
    assert candidate.location.lng == 135.8275275
    assert candidate.formatted_address == "東向中町29, Nara"


def test_map_nearby_place_result_uses_vicinity_when_no_formatted_address():
    """formatted_address 없을 때 vicinity를 주소로 사용"""
    nearby_item = {
        "name": "나라",
        "place_id": "ChIJD1JfOC46AWARdOZKeBQrWLc",
        "geometry": {"location": {"lat": 34.6808126, "lng": 135.8189522}},
        "vicinity": "일본",
    }
    candidate = map_nearby_place_result(nearby_item)
    assert candidate.formatted_address == "일본"


def test_map_directions_to_travel_time():
    """Directions API 응답을 TravelTime 모델로 변환"""
    directions_response = [
        {
            "legs": [
                {
                    "duration": {"value": 600},
                    "distance": {"value": 1200},
                }
            ]
        }
    ]
    travel_time = map_directions_to_travel_time(
        directions_response, mode=TravelMode.walking, origin="A", destination="B"
    )
    assert travel_time.duration_sec == 600
    assert travel_time.distance_m == 1200
    assert travel_time.mode == TravelMode.walking


def test_map_distance_matrix_to_matrix():
    """Distance Matrix API 응답을 TravelTimeMatrix 모델로 변환"""
    matrix_response = {
        "rows": [
            {"elements": [{"status": "OK", "duration": {"value": 100}, "distance": {"value": 200}}]},
            {"elements": [{"status": "ZERO_RESULTS"}]},
        ]
    }
    travel_time_matrix = map_distance_matrix_to_matrix(
        matrix_response=matrix_response,
        mode=TravelMode.driving,
        origins=["O1", "O2"],
        destinations=["D1"],
    )
    assert travel_time_matrix.items[0][0] is not None
    assert travel_time_matrix.items[0][0].duration_sec == 100
    assert travel_time_matrix.items[1][0] is None
