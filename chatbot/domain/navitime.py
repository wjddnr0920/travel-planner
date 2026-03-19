from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class NavitimeRouteTransitInput(BaseModel):
    """
    NAVITIME route_transit 입력 스키마 (LangChain tool args_schema용)
    """
    start_lat: float = Field(..., description="출발 위도")
    start_lon: float = Field(..., description="출발 경도")
    goal_lat: float = Field(..., description="도착 위도")
    goal_lon: float = Field(..., description="도착 경도")

    start_time: str = Field(
        ...,
        description='출발 시각. 예: "2026-01-29T09:00:00" (문서 예시 형식 그대로)',
    )

    limit: int = Field(5, description="경로 개수 (기본 5)")
    term: int = Field(1440, description="검색 시간 범위(분). 기본 1440=24시간")
    datum: str = Field("wgs84", description="좌표 datum (기본 wgs84)")
    coord_unit: str = Field("degree", description="좌표 단위 (기본 degree)")
    timeout_sec: Optional[int] = Field(None, description="요청 타임아웃(초)")


class NavitimeStep(BaseModel):
    """
    sections에서 move 구간을 에이전트가 쓰기 쉽게 정규화한 step
    """
    move_type: str = Field(..., description="walk/local_train/express_train/bus/... (NAVITIME move 값)")
    from_name: Optional[str] = Field(None, description="이동 시작 지점 이름(추정)")
    to_name: Optional[str] = Field(None, description="이동 도착 지점 이름(추정)")

    line_name: Optional[str] = Field(None, description="노선/수단 표시명(예: 徒歩, 東京メトロ銀座線)")
    time_min: Optional[int] = Field(None, description="이동 시간(분)")
    distance_m: Optional[int] = Field(None, description="이동 거리(미터)")

    from_time: Optional[str] = Field(None, description="구간 시작 시각(응답 그대로)")
    to_time: Optional[str] = Field(None, description="구간 종료 시각(응답 그대로)")

    transport_name: Optional[str] = Field(None, description="transport.name (있을 때)")
    fare_yen: Optional[int] = Field(None, description="구간 요금(가능하면 unit_0 기준)")
    raw: Dict[str, Any] = Field(default_factory=dict, description="해당 section 원본")


class NavitimeRouteSummary(BaseModel):
    route_no: Optional[str] = Field(None, description="summary.no")
    total_time_min: Optional[int] = Field(None, description="총 소요시간(분)")
    total_distance_m: Optional[int] = Field(None, description="총 이동거리(미터)")
    walk_distance_m: Optional[int] = Field(None, description="도보 거리(미터)")
    transit_count: Optional[int] = Field(None, description="환승 횟수")
    fare_yen: Optional[int] = Field(None, description="대표 요금(가능하면 unit_0 기준)")
    fare_options: Optional[Dict[str, Any]] = Field(None, description="fare 원본(여러 단위 옵션)")


class NavitimeRoute(BaseModel):
    summary: NavitimeRouteSummary
    steps: List[NavitimeStep]


class NavitimeRouteTransitOutput(BaseModel):
    routes: List[NavitimeRoute]
    unit: Dict[str, Any] = Field(default_factory=dict, description="unit 원본")
    raw: Dict[str, Any] = Field(default_factory=dict, description="원본 응답")