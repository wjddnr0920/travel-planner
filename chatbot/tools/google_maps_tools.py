from __future__ import annotations

from typing import Any, Callable, Optional, Sequence

from langchain_core.tools import tool
from pydantic import BaseModel, Field

from ..domain.models import LatLng, TravelMode, TravelTime, TravelTimeMatrix, PlaceCandidate
from ..services.google_maps.service import GoogleMapsService


class PlaceSearchInput(BaseModel):
    query: str = Field(..., description="Search query, e.g., 東京駅 or Shinjuku Station")
    language: Optional[str] = Field(None, description="Optional language (default uses service config)")
    fields: Optional[Sequence[str]] = Field(None, description="Optional fields to return API result")


class TravelTimeInput(BaseModel):
    origin: str = Field(..., description="Origin place_id (or 'lat,lng')")
    destination: str = Field(..., description="Destination place_id (or 'lat,lng')")
    mode: TravelMode = Field(..., description="walking or driving")


class MatrixInput(BaseModel):
    origins: list[str] = Field(..., description="List of origins (place_id or 'lat,lng')")
    destinations: list[str] = Field(..., description="List of destinations (place_id or 'lat,lng')")
    mode: TravelMode = Field(..., description="walking or driving")


def _to_location(near_lat: Optional[float], near_lng: Optional[float]) -> Optional[LatLng]:
    if near_lat is None or near_lng is None:
        return None
    return LatLng(lat=float(near_lat), lng=float(near_lng))


def build_google_maps_tools(service: GoogleMapsService) -> dict[str, Callable[..., Any]]:
    """
    Returns LangChain tools (callables created by @tool decorator).
    """

    @tool("google_search_place", args_schema=PlaceSearchInput)
    def google_search_place(query: str,
                             language: Optional[str] = None,
                             fields: Optional[Sequence[str]] = None):
        """
        Google Maps의 Places API를 사용해 장소를 검색한다.
          1. find_place로 사용자가 준 장소의 place_id 추출
          2. place로 해당 장소의 formatted_address, name, geometry, place_id 추출

        여기서 geometry 또는 place_id는 Distance Matrix 혹은 Directions API의 origin(s), destination(s)의 인자로 사용
        
        return
            formatted_address: 사용자가 입력한 장소의 주소명(구글맵 기준)
            name: 사용자가 입력한 장소의 실제명(구글맵 기준)
            geometry: 사용자가 입력한 장소의 위도 및 경도(구글맵 기준)
            place_id: 사용자가 입력한 장소의 place_id(구글맵 기준)
        """
        place = service.search_place(
            query=query,
            language=language,
            fields=fields
        )
        # Pydantic 직렬화
        return place.model_dump()

    @tool("google_get_travel_time", args_schema=TravelTimeInput)
    def google_get_travel_time(origin: str, destination: str, mode: TravelMode):
        """
        Google Maps의 Directions API를 사용해 출발지와 도착지까지의 정확한 시간과 거리를 계산한다.
        이 때 도보(walking) 또는 차량(driving) 이용으로 한정한다.
        """
        direction = service.get_travel_time(origin=origin, destination=destination, mode=mode)
        return direction.model_dump()

    @tool("google_get_travel_time_matrix", args_schema=MatrixInput)
    def google_get_travel_time_matrix(origins: list[str], destinations: list[str], mode: TravelMode):
        """
        Google Maps의 Distance Matrix API를 사용해 출발지들과 도착지들 간의 대략적인 시간과 거리를 계산한다.
        이 때 도보(walking) 또는 차량(driving) 이용으로 한정한다.
        또한 출발지와 도착지들 리스트 형태로 여러 장소가 포함될 수 있다."""
        matrix = service.get_travel_time_matrix(origins=origins, destinations=destinations, mode=mode)
        return matrix.model_dump()

    return {
        "google_search_places": google_search_place,
        "google_get_travel_time": google_get_travel_time,
        "google_get_travel_time_matrix": google_get_travel_time_matrix,
    }