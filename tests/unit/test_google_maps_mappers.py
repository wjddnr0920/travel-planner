from chatbot.domain.models import TravelMode
from chatbot.services.google_maps.mappers import (
    map_directions_to_travel_time,
    map_distance_matrix_to_matrix,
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
