"""
JorudanMCPClient 단위 테스트 (에러 케이스 및 정상 응답)
Mock을 사용해 실제 MCP 호출 없이 테스트
"""
import asyncio
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from chatbot.domain.models import JorudanError, TransitSearchResult
from chatbot.services.jorudan_mcp.client import JorudanMCPClient


@pytest.fixture
def mock_mcp_client():
    """Mock MultiServerMCPClient (session은 async context manager)"""
    client = MagicMock()
    session_cm = AsyncMock()
    session_cm.__aenter__.return_value = MagicMock()
    session_cm.__aexit__.return_value = None
    client.session.return_value = session_cm
    return client


@pytest.fixture
def jorudan_mcp_client(mock_mcp_client):
    """테스트용 JorudanMCPClient 인스턴스"""
    return JorudanMCPClient(client=mock_mcp_client, server_name="japan_transfer")


def _run(coro):
    return asyncio.run(coro)


class TestSearchRouteInputValidation:
    """search_route 입력 검증 테스트"""

    def test_empty_from_station_raises_value_error(self, jorudan_mcp_client):
        """빈 from_station → ValueError"""
        with pytest.raises(ValueError, match="from_station is required"):
            _run(jorudan_mcp_client.search_route("", "新宿", "2026-01-30 09:00:00"))

    def test_whitespace_from_station_raises_value_error(self, jorudan_mcp_client):
        """공백만 있는 from_station → ValueError"""
        with pytest.raises(ValueError, match="from_station is required"):
            _run(jorudan_mcp_client.search_route("   ", "新宿", "2026-01-30 09:00:00"))

    def test_empty_to_station_raises_value_error(self, jorudan_mcp_client):
        """빈 to_station → ValueError"""
        with pytest.raises(ValueError, match="to_station is required"):
            _run(jorudan_mcp_client.search_route("東京", "", "2026-01-30 09:00:00"))

    def test_empty_datetime_str_raises_value_error(self, jorudan_mcp_client):
        """빈 datetime_str → ValueError"""
        with pytest.raises(ValueError, match="datetime_str is required"):
            _run(jorudan_mcp_client.search_route("東京", "新宿", ""))


@patch("chatbot.services.jorudan_mcp.client.load_mcp_tools")
class TestSearchRouteMCPResponse:
    """search_route MCP 응답/예외 처리 테스트"""

    def test_tool_not_found_raises_jorudan_error(
        self, mock_load_mcp_tools, jorudan_mcp_client
    ):
        """경로 검색 도구가 없으면 JorudanError"""
        async def _return_no_tools(*args, **kwargs):
            return []  # 도구 목록 비움

        mock_load_mcp_tools.side_effect = _return_no_tools

        with pytest.raises(JorudanError, match="Required MCP tool not found"):
            _run(
                jorudan_mcp_client.search_route(
                    "東京", "新宿", "2026-01-30 09:00:00"
                )
            )

    def test_empty_response_raises_jorudan_error(
        self, mock_load_mcp_tools, jorudan_mcp_client
    ):
        """MCP 응답이 빈 리스트면 JorudanError"""
        route_tool = MagicMock()
        route_tool.name = "search_route_by_station_name"
        route_tool.ainvoke = AsyncMock(return_value=[])

        async def _return_tools(*args, **kwargs):
            return [route_tool]

        mock_load_mcp_tools.side_effect = _return_tools

        with pytest.raises(JorudanError, match="Empty response from Jorudan MCP"):
            _run(
                jorudan_mcp_client.search_route(
                    "東京", "新宿", "2026-01-30 09:00:00"
                )
            )

    def test_response_without_text_item_raises_jorudan_error(
        self, mock_load_mcp_tools, jorudan_mcp_client
    ):
        """type=='text' 항목이 없으면 JorudanError"""
        route_tool = MagicMock()
        route_tool.name = "search_route_by_station_name"
        route_tool.ainvoke = AsyncMock(return_value=[{"type": "other", "id": "x"}])

        async def _return_tools(*args, **kwargs):
            return [route_tool]

        mock_load_mcp_tools.side_effect = _return_tools

        with pytest.raises(
            JorudanError, match="does not contain text item"
        ):
            _run(
                jorudan_mcp_client.search_route(
                    "東京", "新宿", "2026-01-30 09:00:00"
                )
            )

    def test_empty_text_raises_jorudan_error(
        self, mock_load_mcp_tools, jorudan_mcp_client
    ):
        """text 필드가 비어 있으면 JorudanError"""
        route_tool = MagicMock()
        route_tool.name = "search_route_by_station_name"
        route_tool.ainvoke = AsyncMock(
            return_value=[{"type": "text", "text": "", "id": "x"}]
        )

        async def _return_tools(*args, **kwargs):
            return [route_tool]

        mock_load_mcp_tools.side_effect = _return_tools

        with pytest.raises(JorudanError, match="text response is empty"):
            _run(
                jorudan_mcp_client.search_route(
                    "東京", "新宿", "2026-01-30 09:00:00"
                )
            )

    def test_successful_search_route_returns_transit_search_result(
        self, mock_load_mcp_tools, jorudan_mcp_client
    ):
        """정상 응답 시 TransitSearchResult 반환"""
        raw = "検索URL: https://example.com\n4件の経路が見つかりました\n検索実行時刻: 2026-02-03T07:00:00.000Z"
        route_tool = MagicMock()
        route_tool.name = "search_route_by_station_name"
        route_tool.ainvoke = AsyncMock(
            return_value=[{"type": "text", "text": raw, "id": "lc_123"}]
        )

        async def _return_tools(*args, **kwargs):
            return [route_tool]

        mock_load_mcp_tools.side_effect = _return_tools

        result = _run(
            jorudan_mcp_client.search_route(
                "東京", "新宿", "2026-01-30 09:00:00", datetime_type="departure"
            )
        )

        assert isinstance(result, TransitSearchResult)
        assert result.from_station == "東京"
        assert result.to_station == "新宿"
        assert result.query_datetime == "2026-01-30 09:00:00"
        assert result.raw_text == raw
        # 메타(URL, 경로 개수, 실행 시각)는 규칙 기반으로 채우지 않음 → 에이전트 담당
        assert result.search_url is None
        assert result.route_count is None
        assert result.executed_at is None
