from __future__ import annotations

from typing import Any

from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_mcp_adapters.tools import load_mcp_tools

from ...domain.models import JorudanError, TransitSearchResult
from .mappers import map_jorudan_raw_text_to_result


class JorudanMCPClient:
    """
    Jorudan japan-transfer-mcp 서버와의 통신을 담당하는 저수준 클라이언트.

    - transport: stdio
    - command: ``npx -y japan-transfer-mcp``
    - server_name: 기본값 "japan_transfer"

    MCP 호출 및 type=='text' 응답 추출까지 담당
    raw 텍스트 → 도메인 모델 변환은 mappers 모듈이 담당
    """

    def __init__(
        self,
        client: MultiServerMCPClient,
        server_name: str = "japan_transfer",
    ) -> None:
        """
        Parameters
        ----------
        client:
            langchain-mcp-adapters의 MultiServerMCPClient 인스턴스
        server_name:
            jorudan 웹 크롤링 MCP 서버 이름 ("japan_transfer")
        """
        self._client = client
        self._server_name = server_name

    async def search_route(
        self,
        from_station: str,
        to_station: str,
        datetime_str: str,
        datetime_type: str = "departure",
    ) -> TransitSearchResult:
        """
        Jorudan MCP의 역 이름 기반 경로 검색 도구를 이용해
        출발역 → 도착역간 대중교통 경로를 조회한다.

        Parameters
        ----------
        from_station:
            출발역 이름 (예: "東京")
        to_station:
            도착역 이름 (예: "新宿")
        datetime_str:
            검색 기준 시각 (예: "2026-01-30 09:00:00")
        datetime_type:
            "departure" 또는 "arrival" 등 Jorudan MCP가 기대하는 타입 문자열
        """
        # 기본 입력 검증
        if not from_station or not from_station.strip():
            raise ValueError("from_station is required for Jorudan route search.")
        if not to_station or not to_station.strip():
            raise ValueError("to_station is required for Jorudan route search.")
        if not datetime_str or not datetime_str.strip():
            raise ValueError("datetime_str is required for Jorudan route search.")

        # datetime_type이 비어 있으면 기본값으로 강제
        if not datetime_type or not datetime_type.strip():
            datetime_type = "departure"

        try:
            # ─────────────────────────────────────────────────────────────
            # MCP 세션 열기 및 경로 검색용 도구 조회
            # ─────────────────────────────────────────────────────────────
            async with self._client.session(self._server_name) as session:
                # 세션에서 사용 가능한 MCP 도구 로드
                tools = await load_mcp_tools(session)

                tools_by_name: dict[str, Any] = {}
                for t in tools:
                    name = getattr(t, "name", str(t))
                    tools_by_name[name] = t

                route_tool_name = "search_route_by_station_name"
                route_tool = tools_by_name.get(route_tool_name)

                if route_tool is None:
                    raise JorudanError(f"Required MCP tool not found: {route_tool_name}")

                # ─────────────────────────────────────────────────────────
                # MCP 도구 호출 페이로드 구성
                # ─────────────────────────────────────────────────────────
                payload = {
                    "from": from_station,
                    "to": to_station,
                    "datetime": datetime_str,
                    "datetimeType": datetime_type,
                }

                # 실제 도구 호출
                result = await route_tool.ainvoke(payload)

                # ─────────────────────────────────────────────────────────
                # 응답에서 텍스트 추출 + 방어적 검증
                f"""
                MCP response의 텍스트는 다음과 같이 응답됨
                🚃 **東京** から **新宿** への経路検索結果
                📅 検索日時: 2026-01-30 09:00:00
                🔗 検索URL: "URL"
                ⏰ 検索実行時刻: 2026-02-03T12:46:10.065Z

                📋 **4件の経路が見つかりました**

                ## 🛤️ 経路1: 09:02 → 09:15
                ⏱️ 所要時間: 13分 | 🔄 乗換: 0回 | 💰 運賃: 208円 | 📏 距離: 10.3km
                🏷️ ⚡早い 😌楽
                🌱 CO2排出量: 175g (自動車比81.0%削減)

                ### 📍 経路詳細
                🚩 **出発**: 東京 (1番線発)
                🚃 中央線快速(豊田行)


                中央線快速(豊田行) (09:02-09:15, 13分) 💰208円 📏10.3km
                🏁 **到着**: 新宿 (12番線着)

                ---
                """
                # ─────────────────────────────────────────────────────────
                if not isinstance(result, list) or not result:
                    raise JorudanError("Empty response from Jorudan MCP.")

                # 결과 리스트에서 type == 'text' 인 첫 항목을 사용
                text_item: Any | None = None
                for item in result:
                    if isinstance(item, dict) and (item.get("type") == "text"):
                        text_item = item
                        break

                if text_item is None:
                    raise JorudanError("Jorudan MCP response does not contain text item.")

                raw_text = text_item.get("text")
                if not isinstance(raw_text, str) or not raw_text.strip():
                    raise JorudanError("Jorudan MCP text response is empty.")

                return map_jorudan_raw_text_to_result(
                    raw_text=raw_text,
                    from_station=from_station,
                    to_station=to_station,
                    query_datetime=datetime_str,
                )
        except JorudanError:
            raise
        except Exception as e:
            raise JorudanError(f"Failed to search route via Jorudan MCP: {e}") from e


