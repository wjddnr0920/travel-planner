from unittest.mock import MagicMock

import pytest

from chatbot.domain.models import NavitimeError
from chatbot.services.navitime.service import NavitimeService


def _sample_payload() -> dict:
    return {
        "items": [
            {
                "sections": [
                    {"type": "move", "move": "walk", "time": 3, "distance": 110},
                    {"type": "move", "move": "local_train", "time": 2, "distance": 1300},
                ],
                "summary": {
                    "no": "1",
                    "move": {"time": 15, "distance": 1820, "walk_distance": 520, "fare": {"unit_0": 170}},
                },
            },
            {
                "sections": [
                    {"type": "move", "move": "walk", "time": 15, "distance": 1143},
                ],
                "summary": {
                    "no": "2",
                    "move": {"time": 15, "distance": 1143, "walk_distance": 1143},
                },
            },
        ],
        "unit": {"currency": "JPY", "time": "minute", "distance": "metre"},
    }


@pytest.fixture
def mock_navitime_client():
    return MagicMock()


@pytest.fixture
def navitime_service(mock_navitime_client):
    return NavitimeService(client=mock_navitime_client)


def test_search_transit_route_filters_walk_only_routes(navitime_service, mock_navitime_client):
    mock_navitime_client.route_transit.return_value = _sample_payload()

    result = navitime_service.search_transit_route(
        start_lat=35.665251,
        start_lng=139.712092,
        goal_lat=35.661971,
        goal_lng=139.703795,
        start_time="2020-08-19T10:00:00",
    )

    assert len(result.routes) == 1
    assert result.routes[0].no == "1"


def test_search_transit_route_can_keep_walk_only_when_enabled(navitime_service, mock_navitime_client):
    mock_navitime_client.route_transit.return_value = _sample_payload()

    result = navitime_service.search_transit_route(
        start_lat=35.665251,
        start_lng=139.712092,
        goal_lat=35.661971,
        goal_lng=139.703795,
        start_time="2020-08-19T10:00:00",
        allow_walk_only=True,
    )

    assert len(result.routes) == 2


def test_search_transit_route_raises_when_no_routes_after_filter(navitime_service, mock_navitime_client):
    mock_navitime_client.route_transit.return_value = {
        "items": [
            {
                "sections": [{"type": "move", "move": "walk", "time": 5, "distance": 300}],
                "summary": {"move": {"time": 5, "distance": 300, "walk_distance": 300}},
            }
        ]
    }

    with pytest.raises(NavitimeError, match="No NAVITIME routes"):
        navitime_service.search_transit_route(
            start_lat=35.665251,
            start_lng=139.712092,
            goal_lat=35.661971,
            goal_lng=139.703795,
            start_time="2020-08-19T10:00:00",
        )


def test_search_transit_route_validates_input(navitime_service):
    with pytest.raises(ValueError, match="start_time is required"):
        navitime_service.search_transit_route(
            start_lat=35.665251,
            start_lng=139.712092,
            goal_lat=35.661971,
            goal_lng=139.703795,
            start_time="",
        )
