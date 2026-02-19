from chatbot.services.navitime.mappers import (
    extract_summary_fare_yen,
    map_navitime_item,
    map_navitime_response,
)


def _sample_payload() -> dict:
    return {
        "items": [
            {
                "sections": [
                    {"type": "point", "name": "start", "coord": {"lat": 35.665251, "lon": 139.712092}},
                    {"type": "move", "move": "walk", "line_name": "walk", "time": 3, "distance": 110},
                    {"type": "point", "name": "station_a", "coord": {"lat": 35.665226, "lon": 139.712009}},
                    {
                        "type": "move",
                        "move": "local_train",
                        "line_name": "metro_line",
                        "time": 2,
                        "distance": 1300,
                    },
                    {"type": "point", "name": "goal", "coord": {"lat": 35.661971, "lon": 139.703795}},
                ],
                "summary": {
                    "no": "1",
                    "move": {
                        "time": 15,
                        "distance": 1820,
                        "walk_distance": 520,
                        "transit_count": 0,
                        "fare": {"unit_0": 170, "unit_48": 168},
                    },
                },
            },
            {
                "sections": [
                    {"type": "point", "name": "start", "coord": {"lat": 35.665251, "lon": 139.712092}},
                    {"type": "move", "move": "walk", "line_name": "walk", "time": 15, "distance": 1143},
                    {"type": "point", "name": "goal", "coord": {"lat": 35.661971, "lon": 139.703795}},
                ],
                "summary": {
                    "no": "2",
                    "move": {
                        "time": 15,
                        "distance": 1143,
                        "walk_distance": 1143,
                        "transit_count": 0,
                    },
                },
            },
        ],
        "unit": {"currency": "JPY", "time": "minute", "distance": "metre"},
    }


def test_extract_summary_fare_yen_uses_minimum_fare_value():
    fare = extract_summary_fare_yen({"fare": {"unit_0": 170, "unit_48": 168}})
    assert fare == 168


def test_map_navitime_item_marks_train_route():
    first_item = _sample_payload()["items"][0]
    route = map_navitime_item(first_item)

    assert route.no == "1"
    assert route.total_time_min == 15
    assert route.walk_distance_m == 520
    assert route.fare_yen == 168
    assert route.has_train_or_subway is True


def test_map_navitime_response_maps_unit_and_all_routes():
    result = map_navitime_response(
        payload=_sample_payload(),
        start="35.665251,139.712092",
        goal="35.661971,139.703795",
        query_start_time="2020-08-19T10:00:00",
    )

    assert result.provider == "navitime"
    assert result.currency == "JPY"
    assert result.unit_time == "minute"
    assert result.unit_distance == "metre"
    assert len(result.routes) == 2
    assert result.routes[0].has_train_or_subway is True
    assert result.routes[1].has_train_or_subway is False
