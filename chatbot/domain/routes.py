from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field

class RouteMatrixPlace(BaseModel):
    """
    origin/destination 입력용.
    placeId 사용
    """
    placeId: str = Field(..., description="Google Places placeId")

class ComputeRouteMatrixInput(BaseModel):
    """
    Route Matrix Tool 입력 스키마.
    """
    origins: List[RouteMatrixPlace]
    destinations: List[RouteMatrixPlace]

    travel_mode: str = Field("DRIVE", description="DRIVE/WALK/BICYCLE/TRANSIT/TWO_WHEELER")
    routing_preference: str = Field("TRAFFIC_UNAWARE", description="TRAFFIC_UNAWARE/TRAFFIC_AWARE/TRAFFIC_AWARE_OPTIMAL")
    departure_time_rfc3339: Optional[str] = Field(None, description="출발시간 RFC3339 (예: 2026-02-25T09:00:00+09:00)")
    language_code: str = Field("ko-KR", description="응답 언어 코드")
    units: str = Field("METRIC", description="METRIC/IMPERIAL")
    field_mask: Optional[str] = Field(None, description="Routes API FieldMask (옵션)")
    timeout_sec: Optional[int] = Field(None, description="요청 타임아웃(초)")

class RouteMatrixElement(BaseModel):
    """
    Route Matrix element(원소) 정규화 모델.
    """
    originIndex: int
    destinationIndex: int
    distanceMeters: Optional[int] = None
    duration: Optional[str] = None
    condition: Optional[str] = None
    status: Dict[str, Any] = Field(default_factory=dict)

class ComputeRouteMatrixOutput(BaseModel):
    """
    Tool 출력 스키마.
    - elements: element를 모델로 파싱한 결과
    - raw: 원본 리스트
    """
    elements: List[RouteMatrixElement]
    raw: List[Dict[str, Any]]