from __future__ import annotations

from enum import Enum
from typing import Optional, Union

from pydantic import BaseModel, Field


class LatLng(BaseModel):
    lat: float
    lng: float


class PlaceCandidate(BaseModel):
    '''
    파라미터 (검증은 service 레이어에서):
      - name -> 구글맵에서의 실제 장소명
      - place_id -> 장소의 디테일한 정보 검색 시 사용
      - location -> 장소의 위도와 경도
      - formatted_address (default: None) -> 장소의 주소

    Note: API 응답이 불완전할 수 있어 모든 필드를 Optional로 처리하고,
          실제 필수 여부 검증은 service 레이어에서 수행
    '''
    name: str = ""
    place_id: str = ""
    formatted_address: Optional[str] = None
    location: Optional[LatLng] = None  # API 응답에 geometry가 없을 수 있음


class TravelMode(str, Enum):
    '''
    walking 또는 driving 만 허용, 구글맵 API에서 일본은 transit 지원X
    '''
    walking = "walking"
    driving = "driving"


OriginLike = Union[str, LatLng]       # place_id나 위도/경도 사용
DestinationLike = Union[str, LatLng]  # place_id나 위도/경도 사용


class TravelTime(BaseModel):
    mode: TravelMode
    duration_sec: int  # directions의 소요 시간은 초 기준으로 return
    distance_m: int    # directions의 거리는 m 기준으로 return
    provider: str = "google"

    # 출발지와 도착지를 참고하기 위한 디버깅용
    origin: Optional[OriginLike] = None
    destination: Optional[DestinationLike] = None


class TravelTimeMatrix(BaseModel):
    '''
    items:
    출발지들(origins)과 도착지들(destinations) 조합마다 이동 시간과 거리를 담는 2차원 리스트
    items[i][j]
      - i: 출발지
      - j: 도착지
      - 출발지 -> 도착지의 status가 OK가 아닐 수도 있기 때문에 None이 포함될 수 있음
    '''
    mode: TravelMode
    origins: list[str]
    destinations: list[str]
    items: list[list[Optional[TravelTime]]]
    provider: str = "google"


class GoogleMapsError(RuntimeError):
    """Raised when Google Maps API returns unexpected/empty results."""
    pass


def stringify_location(location: OriginLike) -> str:
    """
    LatLng를 "lat,lng" 문자열로 변환 (Distance Matrix / Directions API용).
    문자열(place_id)은 "place_id:..." 형식으로 반환.
    """
    if isinstance(location, LatLng):
        return f"{location.lat},{location.lng}"
    return f"place_id:{location}"


class TransitLeg(BaseModel):
    """
    Jorudan MCP를 통해 조회한 대중교통 경로의 한 구간(leg)을 표현하는 모델.

    Note:
      - 현재 MCP 도구는 마크다운 텍스트 형태로 결과를 반환하므로,
        이 모델은 추후 텍스트 파서를 통해 구조화된 정보를 만들 때 사용한다.
      - Jorudan 응답 구조는 변경될 수 있으므로, 필드는 방어적으로 Optional을 넉넉하게 두고
        실제 필수 여부 검증은 service 레이어에서 수행한다.
    """

    from_station: str = ""  # 출발역 이름
    to_station: str = ""  # 도착역 이름

    departure_time: Optional[str] = None  # 예: "09:00"
    arrival_time: Optional[str] = None  # 예: "09:25"

    line_name: Optional[str] = None  # 이용 노선명 (예: "JR山手線")
    train_type: Optional[str] = None  # 열차 종류 (예: "快速", "各停")

    fare_yen: Optional[int] = None  # 해당 구간 요금(엔화), 전체 요금만 제공될 경우 None


class TransitRoute(BaseModel):
    """
    Jorudan MCP를 통해 조회한 하나의 전체 경로를 표현하는 모델.

    - 여러 개의 leg(구간)으로 구성
    - 총 소요 시간 / 요금 / 환승 횟수 등의 요약 정보를 포함
    """

    total_duration_min: int = 0  # 총 소요 시간 (분 단위)
    total_fare_yen: Optional[int] = None  # 총 요금(엔화)

    transfers: int = 0  # 환승 횟수

    legs: list[TransitLeg] = Field(default_factory=list)

    provider: str = "jorudan"


class TransitSearchResult(BaseModel):
    """
    Jorudan MCP의 search_route_by_station_name 도구가 반환하는
    마크다운 텍스트 결과를 래핑하는 상위 도메인 모델.

    MCP는 하나의 텍스트 블록만 제공하므로, 이 레이어에서는 raw_text와 쿼리 인자만
    채운다. 검색 URL·실행 시각·경로 개수·요금·경로별 구간 등은 규칙 기반 파싱하지 않고
    LLM 에이전트가 raw_text를 해석해 필요 시 추출한다(지하철·비행기·버스 등
    수단이 섞이면 형식이 달라 규칙 기반 한계가 있음).
    """

    from_station: str
    to_station: str

    query_datetime: str  # 예: "2026-01-30 09:00:00"

    raw_text: str  # MCP가 반환한 전체 마크다운 텍스트 (에이전트가 여기서 메타/구조 추출)

    # 아래는 규칙 기반으로 채우지 않음. 에이전트 등이 필요 시 raw_text에서 추출해 사용.
    search_url: Optional[str] = None
    route_count: Optional[int] = None
    executed_at: Optional[str] = None

    provider: str = "jorudan"


class JorudanError(RuntimeError):
    """Raised when Jorudan MCP returns unexpected/empty results."""

    pass


class NavitimeCoord(BaseModel):
    lat: float
    lon: float


class NavitimeSection(BaseModel):
    type: str
    name: Optional[str] = None
    move: Optional[str] = None
    line_name: Optional[str] = None
    from_time: Optional[str] = None
    to_time: Optional[str] = None
    time_min: Optional[int] = None
    distance_m: Optional[int] = None
    node_id: Optional[str] = None
    gateway: Optional[str] = None
    coord: Optional[NavitimeCoord] = None
    transport_name: Optional[str] = None
    transport_company: Optional[str] = None


class NavitimeRoute(BaseModel):
    no: Optional[str] = None
    total_time_min: int = 0
    total_distance_m: int = 0
    walk_distance_m: int = 0
    transit_count: Optional[int] = None
    fare_yen: Optional[int] = None
    from_time: Optional[str] = None
    to_time: Optional[str] = None
    has_train_or_subway: bool = False
    sections: list[NavitimeSection] = Field(default_factory=list)


class NavitimeSearchResult(BaseModel):
    provider: str = "navitime"
    start: str
    goal: str
    query_start_time: Optional[str] = None
    currency: str = "JPY"
    unit_time: str = "minute"
    unit_distance: str = "metre"
    routes: list[NavitimeRoute] = Field(default_factory=list)


class NavitimeError(RuntimeError):
    """Raised when NAVITIME returns invalid/empty/unusable response."""


class NavitimeRetryableError(NavitimeError):
    """Raised for retryable NAVITIME failures such as 429/5xx."""
