"""
Jorudan MCP mappers 단위 테스트.
raw_text + 쿼리 인자만 TransitSearchResult에 채우는지 검증.
메타데이터(URL, 경로 개수, 실행 시각)는 규칙 기반으로 추출하지 않으므로 항상 None.
"""
from chatbot.domain.models import TransitSearchResult
from chatbot.services.jorudan_mcp.mappers import map_jorudan_raw_text_to_result


def test_map_jorudan_raw_text_to_result_only_raw_and_query_params():
    """raw_text와 쿼리 인자만 채우고, 메타는 채우지 않음"""
    raw = (
        "検索URL: https://example.com\n"
        "4件の経路が見つかりました\n"
        "検索実行時刻: 2026-02-03T07:00:00.000Z"
    )
    result = map_jorudan_raw_text_to_result(
        raw_text=raw,
        from_station="東京",
        to_station="新宿",
        query_datetime="2026-01-30 09:00:00",
    )
    assert isinstance(result, TransitSearchResult)
    assert result.from_station == "東京"
    assert result.to_station == "新宿"
    assert result.query_datetime == "2026-01-30 09:00:00"
    assert result.raw_text == raw
    # 메타는 규칙 기반으로 채우지 않음 → 에이전트 담당
    assert result.search_url is None
    assert result.route_count is None
    assert result.executed_at is None


def test_map_jorudan_raw_text_to_result_minimal():
    """최소 입력(raw_text + 쿼리 인자)만으로 TransitSearchResult 생성"""
    raw = "経路情報のみ"
    result = map_jorudan_raw_text_to_result(
        raw_text=raw,
        from_station="大阪",
        to_station="京都",
        query_datetime="2026-02-01 10:00:00",
    )
    assert result.from_station == "大阪"
    assert result.to_station == "京都"
    assert result.query_datetime == "2026-02-01 10:00:00"
    assert result.raw_text == raw
    assert result.search_url is None
    assert result.route_count is None
    assert result.executed_at is None


def test_map_jorudan_raw_text_to_result_route_count_only():
    """経路件수만 있는 경우"""
    raw = "1件の経路が見つかりました"
    result = map_jorudan_raw_text_to_result(
        raw_text=raw,
        from_station="A",
        to_station="B",
        query_datetime="2026-01-01 00:00:00",
    )
    assert result.route_count is None  # 메타는 에이전트 담당
    assert result.search_url is None
    assert result.executed_at is None
