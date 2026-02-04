"""
목적지 근처 대중교통 거점(지하철역·기차역·버스 정류장) 탐색.
"""
from __future__ import annotations

from ...domain.models import LatLng, PlaceCandidate
from .service import GoogleMapsService

# Places API type 값 (대중교통 거점)
TRANSIT_PLACE_TYPES = ("subway_station", "train_station", "bus_station")


class TransitHubFinder:
    """
    좌표 기준 반경 내 지하철역·기차역·버스 정류장을 찾는다.
    subway_station, train_station, bus_station 각각 검색 후
    place_id 기준 중복 제거, 최대 limit개 반환.
    """

    def __init__(
        self,
        google_maps_service: GoogleMapsService,
        limit: int = 5,
        default_radius: int = 500,
    ) -> None:
        self._service = google_maps_service
        self._limit = max(1, limit)
        self._default_radius = max(1, default_radius)

    def find_nearby_stations(
        self,
        lat: float,
        lng: float,
        radius: int | None = None,
    ) -> list[PlaceCandidate]:
        """
        주변 대중교통 거점(지하철역·기차역·버스 정류장)을 검색한다.
        같은 장소가 여러 타입에 나오면 place_id 기준으로 한 번만 포함한다.
        """
        location = LatLng(lat=lat, lng=lng)
        r = radius if radius is not None else self._default_radius

        # 타입별로 각각 검색 (각 타입당 limit개까지 요청해 병합 후 잘라도 됨)
        seen_ids: set[str] = set()
        merged: list[PlaceCandidate] = []

        for place_type in TRANSIT_PLACE_TYPES:
            candidates = self._service.search_nearby_places(
                location=location,
                place_type=place_type,
                radius=r,
                limit=self._limit,
            )
            for c in candidates:
                if c.place_id and c.place_id not in seen_ids:
                    seen_ids.add(c.place_id)
                    merged.append(c)
                    if len(merged) >= self._limit:
                        return merged[: self._limit]

        return merged[: self._limit]
