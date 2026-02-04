"""
JorudanTransitService 단위 테스트
Mock JorudanMCPClient를 사용해 실제 MCP 호출 없이 테스트
"""
import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest

from chatbot.domain.models import TransitSearchResult
from chatbot.services.jorudan_mcp.service import JorudanTransitService


@pytest.fixture
def mock_jorudan_mcp_client():
    """Mock JorudanMCPClient"""
    return MagicMock()


@pytest.fixture
def jorudan_transit_service(mock_jorudan_mcp_client):
    """테스트용 JorudanTransitService 인스턴스"""
    return JorudanTransitService(client=mock_jorudan_mcp_client)


def _run(coro):
    return asyncio.run(coro)


class TestSearchRouteByStationName:
    """search_route_by_station_name 메서드 테스트"""

    def test_delegates_to_client_with_correct_params(
        self, jorudan_transit_service, mock_jorudan_mcp_client
    ):
        """클라이언트 search_route에 올바른 인자로 위임"""
        result = TransitSearchResult(
            from_station="東京",
            to_station="新宿",
            query_datetime="2026-01-30 09:00:00",
            raw_text="dummy",
        )
        mock_jorudan_mcp_client.search_route = AsyncMock(return_value=result)

        got = _run(
            jorudan_transit_service.search_route_by_station_name(
                from_station="東京",
                to_station="新宿",
                datetime_str="2026-01-30 09:00:00",
                datetime_type="departure",
            )
        )

        mock_jorudan_mcp_client.search_route.assert_called_once_with(
            from_station="東京",
            to_station="新宿",
            datetime_str="2026-01-30 09:00:00",
            datetime_type="departure",
        )
        assert got is result
        assert got.from_station == "東京"
        assert got.to_station == "新宿"

    def test_datetime_type_none_uses_default(
        self, jorudan_transit_service, mock_jorudan_mcp_client
    ):
        """datetime_type이 None이면 departure로 전달"""
        result = TransitSearchResult(
            from_station="東京",
            to_station="新宿",
            query_datetime="2026-01-30 09:00:00",
            raw_text="dummy",
        )
        mock_jorudan_mcp_client.search_route = AsyncMock(return_value=result)

        _run(
            jorudan_transit_service.search_route_by_station_name(
                from_station="東京",
                to_station="新宿",
                datetime_str="2026-01-30 09:00:00",
                datetime_type=None,
            )
        )

        mock_jorudan_mcp_client.search_route.assert_called_once_with(
            from_station="東京",
            to_station="新宿",
            datetime_str="2026-01-30 09:00:00",
            datetime_type="departure",
        )

    def test_datetime_type_whitespace_uses_default(
        self, jorudan_transit_service, mock_jorudan_mcp_client
    ):
        """datetime_type이 공백만 있으면 departure로 전달"""
        result = TransitSearchResult(
            from_station="東京",
            to_station="新宿",
            query_datetime="2026-01-30 09:00:00",
            raw_text="dummy",
        )
        mock_jorudan_mcp_client.search_route = AsyncMock(return_value=result)

        _run(
            jorudan_transit_service.search_route_by_station_name(
                from_station="東京",
                to_station="新宿",
                datetime_str="2026-01-30 09:00:00",
                datetime_type="   ",
            )
        )

        mock_jorudan_mcp_client.search_route.assert_called_once_with(
            from_station="東京",
            to_station="新宿",
            datetime_str="2026-01-30 09:00:00",
            datetime_type="departure",
        )

    def test_datetime_type_arrival_passed_to_client(
        self, jorudan_transit_service, mock_jorudan_mcp_client
    ):
        """datetime_type='arrival' 이면 그대로 클라이언트에 전달"""
        result = TransitSearchResult(
            from_station="東京",
            to_station="新宿",
            query_datetime="2026-01-30 09:00:00",
            raw_text="dummy",
        )
        mock_jorudan_mcp_client.search_route = AsyncMock(return_value=result)

        _run(
            jorudan_transit_service.search_route_by_station_name(
                from_station="東京",
                to_station="新宿",
                datetime_str="2026-01-30 09:00:00",
                datetime_type="arrival",
            )
        )

        mock_jorudan_mcp_client.search_route.assert_called_once_with(
            from_station="東京",
            to_station="新宿",
            datetime_str="2026-01-30 09:00:00",
            datetime_type="arrival",
        )
