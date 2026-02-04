"""
Jorudan MCP 연동 통합 테스트 (실제 npx japan-transfer-mcp 호출)
Node/npx 설치 및 japan-transfer-mcp 실행 가능 환경에서만 실행
"""
import asyncio
import shutil

import pytest

from langchain_mcp_adapters.client import MultiServerMCPClient

from chatbot.services.jorudan_mcp.client import JorudanMCPClient
from chatbot.services.jorudan_mcp.service import JorudanTransitService


pytestmark = pytest.mark.integration


def _has_npx() -> bool:
    """npx 사용 가능 여부 확인"""
    return shutil.which("npx") is not None


def _skip_reason() -> str:
    if not _has_npx():
        return "npx not found (Node.js required for japan-transfer-mcp)"
    return ""


@pytest.fixture
def jorudan_mcp_client():
    """실제 MCP 클라이언트 (stdio, npx -y japan-transfer-mcp)"""
    client = MultiServerMCPClient(
        {
            "japan_transfer": {
                "transport": "stdio",
                "command": "npx",
                "args": ["-y", "japan-transfer-mcp"],
            }
        }
    )
    return JorudanMCPClient(client=client, server_name="japan_transfer")


@pytest.fixture
def jorudan_transit_service(jorudan_mcp_client):
    """JorudanTransitService 인스턴스"""
    return JorudanTransitService(client=jorudan_mcp_client)


def _run(coro):
    return asyncio.run(coro)


@pytest.mark.skipif(not _has_npx(), reason=_skip_reason())
def test_live_search_route_tokyo_to_shinjuku(jorudan_transit_service):
    """도쿄역 → 신주쿠역 경로 검색 (실제 MCP 호출)"""
    result = _run(
        jorudan_transit_service.search_route_by_station_name(
            from_station="東京",
            to_station="新宿",
            datetime_str="2026-01-30 09:00:00",
            datetime_type="departure",
        )
    )

    assert result.from_station == "東京"
    assert result.to_station == "新宿"
    assert result.query_datetime == "2026-01-30 09:00:00"
    assert result.raw_text
    assert "東京" in result.raw_text
    assert "新宿" in result.raw_text
    # route_count 등 메타는 규칙 기반으로 채우지 않음(에이전트 담당)
