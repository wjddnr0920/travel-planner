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
