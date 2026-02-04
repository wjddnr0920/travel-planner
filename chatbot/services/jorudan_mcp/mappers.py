from __future__ import annotations

from ...domain.models import TransitSearchResult


def map_jorudan_raw_text_to_result(
    raw_text: str,
    from_station: str,
    to_station: str,
    query_datetime: str,
) -> TransitSearchResult:
    """
    Jorudan MCP가 반환한 raw 텍스트와 쿼리 인자를 TransitSearchResult로 변환.

    검색 URL, 실행 시각, 경로 개수, 요금, 경로별 구간 등 메타/구조 정보는
    규칙 기반으로 추출하지 않는다. MCP 응답에 지하철·비행기·버스 등이 섞이면
    형식이 달라지므로, 이 레이어에서는 raw_text와 쿼리 인자만 채우고
    메타데이터·구조화 추출은 LLM 에이전트에게 맡긴다.
    """
    return TransitSearchResult(
        from_station=from_station,
        to_station=to_station,
        query_datetime=query_datetime,
        raw_text=raw_text,
    )
