from __future__ import annotations

from typing import Any, Callable, Optional

from langchain_core.tools import tool
from pydantic import BaseModel, Field

from ..services.jorudan_mcp.service import JorudanTransitService


class JorudanRouteSearchInput(BaseModel):
    """역 이름 기반 조르단 대중교통 경로 검색 입력"""

    from_station: str = Field(..., description='출발역 이름 (예: "東京")')
    to_station: str = Field(..., description='도착역 이름 (예: "新宿")')
    datetime_str: str = Field(
        ...,
        description='검색 기준 시각 (예: "2026-01-30 09:00:00")',
    )
    datetime_type: Optional[str] = Field(
        None,
        description='검색 기준 타입 (예: "departure" 또는 "arrival", 기본값은 서비스 설정)',
    )


def build_jorudan_mcp_tools(
    service: JorudanTransitService,
) -> dict[str, Callable[..., Any]]:
    """
    JorudanTransitService를 LangChain Tool 형태로 감싼 도구들을 생성한다.
    """

    @tool("jorudan_search_route_by_station_name", args_schema=JorudanRouteSearchInput)
    async def jorudan_search_route_by_station_name(
        from_station: str,
        to_station: str,
        datetime_str: str,
        datetime_type: Optional[str] = None,
    ) -> dict[str, Any]:
        """
        조르단 japan-transfer-mcp를 이용해
        역 이름 기반 대중교통 경로를 조회한다.

        - 예: from_station=\"東京\", to_station=\"新宿\"
        - datetime_str: \"YYYY-MM-DD HH:MM:SS\" 형식 문자열
        - datetime_type: \"departure\" / \"arrival\" (미지정 시 서비스 기본값 사용)

        반환 값은 TransitSearchResult를 직렬화한 dict 이다.
        """
        result = await service.search_route_by_station_name(
            from_station=from_station,
            to_station=to_station,
            datetime_str=datetime_str,
            datetime_type=datetime_type,
        )
        return result.model_dump()

    return {
        "jorudan_search_route_by_station_name": jorudan_search_route_by_station_name,
    }

