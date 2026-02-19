from unittest.mock import MagicMock

from chatbot.domain.models import NavitimeRoute, NavitimeSearchResult
from chatbot.tools.navitime_tools import build_navitime_tools


def test_navitime_tool_invokes_service_and_returns_serialized_result():
    mock_service = MagicMock()
    mock_service.search_transit_route.return_value = NavitimeSearchResult(
        start="35.665251,139.712092",
        goal="35.661971,139.703795",
        query_start_time="2020-08-19T10:00:00",
        routes=[
            NavitimeRoute(
                no="1",
                total_time_min=15,
                total_distance_m=1820,
                walk_distance_m=520,
                has_train_or_subway=True,
            )
        ],
    )

    tools = build_navitime_tools(mock_service)
    tool = tools["navitime_search_transit_route"]

    result = tool.invoke(
        {
            "start_lat": 35.665251,
            "start_lng": 139.712092,
            "goal_lat": 35.661971,
            "goal_lng": 139.703795,
            "start_time": "2020-08-19T10:00:00",
            "limit": 5,
            "term": 1440,
            "allow_walk_only": False,
        }
    )

    assert result["provider"] == "navitime"
    assert len(result["routes"]) == 1
    mock_service.search_transit_route.assert_called_once_with(
        start_lat=35.665251,
        start_lng=139.712092,
        goal_lat=35.661971,
        goal_lng=139.703795,
        start_time="2020-08-19T10:00:00",
        limit=5,
        term=1440,
        allow_walk_only=False,
    )
