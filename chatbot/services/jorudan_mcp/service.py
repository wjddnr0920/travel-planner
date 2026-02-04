from __future__ import annotations

from typing import Final

from ...domain.models import TransitSearchResult
from .client import JorudanMCPClient


class JorudanTransitService:
    """
    Jorudan MCP를 이용해 역 이름 기반 대중교통 경로를 조회하는 서비스 레이어.

    - 입력: 출발역/도착역 이름, 검색 기준 시각(문자열), datetime_type
    - 출력: MCP가 반환한 마크다운 텍스트와 최소 메타데이터를 감싼 TransitSearchResult
    """

    DEFAULT_DATETIME_TYPE: Final[str] = "departure"

    def __init__(self, client: JorudanMCPClient) -> None:
        self._client = client

    async def search_route_by_station_name(
        self,
        from_station: str,
        to_station: str,
        datetime_str: str,
        datetime_type: str | None = None,
    ) -> TransitSearchResult:
        """
        예: "東京" → "新宿" 과 같은 역 이름 기반 경로 검색.

        Parameters
        ----------
        from_station:
            출발역 이름 (예: "東京").
        to_station:
            도착역 이름 (예: "新宿").
        datetime_str:
            검색 기준 시각 (예: "2026-01-30 09:00:00").
        datetime_type:
            "departure" / "arrival" 등 Jorudan MCP가 기대하는 타입 문자열.
            None 이면 DEFAULT_DATETIME_TYPE 으로 대체.
        """
        effective_datetime_type = (datetime_type or self.DEFAULT_DATETIME_TYPE).strip() or self.DEFAULT_DATETIME_TYPE

        return await self._client.search_route(
            from_station=from_station,
            to_station=to_station,
            datetime_str=datetime_str,
            datetime_type=effective_datetime_type,
        )

