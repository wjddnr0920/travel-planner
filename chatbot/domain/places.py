from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field

class PlacesTextSearchInput(BaseModel):
    """
    LangChain Tool 입력 스키마.

    Tool을 structured tool로 만들면,
    LLM이 이 스키마를 보고 어떤 값을 넣어야 하는지 학습한다.
    """
    text_query: str = Field(..., description="검색할 텍스트 쿼리 (예: '난바역 근처 호텔')")
    field_mask: Optional[str] = Field(None, description="Places API FieldMask (옵션)")
    timeout_sec: Optional[int] = Field(None, description="요청 타임아웃(초), 미지정 시 기본값 사용")

class PlaceBrief(BaseModel):
    """
    에이전트가 다루기 쉬운 형태로 Places 결과를 최소 필드로 정리한 모델.
    """
    id: str
    latitude: float
    longitude: float
    display_name: Optional[str] = None
    formatted_address: Optional[str] = None

class PlacesTextSearchOutput(BaseModel):
    """
    Tool 출력 스키마.
    - places: 정규화된 결과(에이전트가 쓰기 쉬움)
    - raw: 원본 응답(디버깅/추적용)
    """
    places: List[PlaceBrief]
    raw: Dict[str, Any] = None