from chatbot.domain.models import TravelMode
from chatbot.services.google_maps.mappers import (
    map_directions_to_travel_time,
    map_distance_matrix_to_matrix,
    map_place_result,
)


def test_map_place_result():
    place = {
        "name": "東京駅",
        "place_id": "test_place_id",
        "formatted_address": "Japan, 〒100-0005 Tokyo, Chiyoda City, Marunouchi, 1 Chome−9",
        "geometry": {"location": {"lat": 35.681236, "lng": 139.767125}},
        "types": ["train_station"],
        "rating": 4.5,
    }
    c = map_place_result(place)
    assert c.name == "東京駅"
    assert c.place_id == "test_place_id"
    assert c.location.lat == 35.681236
    assert c.location.lng == 139.767125


def test_map_directions_to_travel_time():
    directions = [
        {
            "legs": [
                {
                    "duration": {"value": 600},
                    "distance": {"value": 1200},
                }
            ]
        }
    ]
    t = map_directions_to_travel_time(directions, mode=TravelMode.walking, origin="A", destination="B")
    assert t.duration_sec == 600
    assert t.distance_m == 1200
    assert t.mode == TravelMode.walking


def test_map_distance_matrix_to_matrix():
    matrix = {
        "rows": [
            {"elements": [{"status": "OK", "duration": {"value": 100}, "distance": {"value": 200}}]},
            {"elements": [{"status": "ZERO_RESULTS"}]},
        ]
    }
    m = map_distance_matrix_to_matrix(
        matrix=matrix,
        mode=TravelMode.driving,
        origins=["O1", "O2"],
        destinations=["D1"],
    )
    assert m.items[0][0] is not None
    assert m.items[0][0].duration_sec == 100
    assert m.items[1][0] is None
