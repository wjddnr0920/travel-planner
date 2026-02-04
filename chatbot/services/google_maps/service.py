from __future__ import annotations

import logging
from datetime import datetime
from typing import Optional, Sequence

import googlemaps
from googlemaps.exceptions import ApiError, Timeout, TransportError
from tenacity import (
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
    before_sleep_log,
)

from ...domain.models import (
    DestinationLike,
    GoogleMapsError,
    LatLng,
    OriginLike,
    PlaceCandidate,
    TravelMode,
    TravelTime,
    TravelTimeMatrix,
    stringify_location,
)
from .mappers import (
    map_directions_to_travel_time,
    map_distance_matrix_to_matrix,
    map_nearby_place_result,
    map_place_result,
)

logger = logging.getLogger(__name__)

# 재시도 가능한 예외 타입 (일시적인 네트워크/서버 오류)
RETRYABLE_EXCEPTIONS = (Timeout, TransportError)

# 재시도 설정
DEFAULT_RETRY = retry(
    retry=retry_if_exception_type(RETRYABLE_EXCEPTIONS),
    stop=stop_after_attempt(3),  # 최대 3회 시도
    wait=wait_exponential(multiplier=1, min=1, max=10),  # 1s, 2s, 4s... 최대 10s
    before_sleep=before_sleep_log(logger, logging.WARNING),
    reraise=True,
)


class GoogleMapsService:
    """
    Google Maps API 클래스
      - 장소 검색
      - 정확한 이동 시간 및 거리 (walking / driving)
      - 여러 장소별 이동 시간 및 거리 (walking / driving)

    네트워크 오류(Timeout, TransportError) 발생 시 최대 3회까지 지수 백오프로 재시도
    """

    def __init__(
        self,
        client: googlemaps.Client,
        default_language: str = "ja",
        region: str = "jp",
        places_limit: int = 5,
    ) -> None:
        self._client = client
        self._default_language = default_language
        self._region = region
        self._places_limit = max(1, int(places_limit))

    # ─────────────────────────────────────────────────────────────────────────
    # 내부 API 호출 헬퍼 (재시도 적용)
    # ─────────────────────────────────────────────────────────────────────────

    @DEFAULT_RETRY
    def _call_find_place(self, **kwargs) -> dict:
        """find_place API 호출 (재시도 적용)"""
        return self._client.find_place(**kwargs)

    @DEFAULT_RETRY
    def _call_place(self, **kwargs) -> dict:
        """place API 호출 (재시도 적용)"""
        return self._client.place(**kwargs)

    @DEFAULT_RETRY
    def _call_directions(self, **kwargs) -> list:
        """directions API 호출 (재시도 적용)"""
        return self._client.directions(**kwargs)

    @DEFAULT_RETRY
    def _call_distance_matrix(self, **kwargs) -> dict:
        """distance_matrix API 호출 (재시도 적용)"""
        return self._client.distance_matrix(**kwargs)

    @DEFAULT_RETRY
    def _call_places_nearby(self, **kwargs) -> dict:
        """places_nearby API 호출 (재시도 적용)"""
        return self._client.places_nearby(**kwargs)

    # ─────────────────────────────────────────────────────────────────────────
    # 공개 메서드
    # ─────────────────────────────────────────────────────────────────────────

    def search_place(
        self,
        query: str,
        language: Optional[str] = None,
        fields: Optional[Sequence[str]] = None
    ) -> list[PlaceCandidate]:
        """
        Places API를 사용해 장소 검색
          1. find_place로 사용자가 준 장소의 place_id 추출
          2. place로 해당 장소의 formatted_address, name, geometry, place_id 추출
        """
        if not query or not query.strip():
            raise ValueError("query is required for place search.")

        find_place_fields = list(fields) if fields is not None else ["place_id"]

        find_place_params = {
            "input": query,
            "input_type": "textquery",
            "language": language or self._default_language,
            "fields": find_place_fields
        }

        find_place_response = self._call_find_place(**find_place_params)
        candidates = find_place_response.get("candidates") or []

        if not candidates:
            raise GoogleMapsError(f"No candidates found for query='{query}'.")
        place_id = candidates[0].get("place_id")

        place_detail_params = {
            "place_id": place_id,
            "language": language or self._default_language,
            "fields": ["formatted_address", "name", "geometry", "place_id"],
        }

        place_detail_response = self._call_place(**place_detail_params)

        place_result = place_detail_response.get("result") or {}
        place = map_place_result(place_result)

        # 필수 필드 검증: place_id, name, location이 모두 존재해야 함
        if not place or not (place.place_id and place.name and place.location):
            raise GoogleMapsError(f"Place result missing required fields for query='{query}'.")

        return [place]

    def search_nearby_places(
        self,
        location: LatLng,
        place_type: str,
        radius: int,
        limit: int,
        language: Optional[str] = None,
    ) -> list[PlaceCandidate]:
        """
        Places API places_nearby로 좌표 기준 반경 내 특정 타입 장소 검색.
        결과 없으면 빈 리스트 반환 (예외 없음).
        """
        location_str = f"{location.lat},{location.lng}"
        params: dict = {
            "location": location_str,
            "radius": radius,
            "type": place_type,
            "language": language or self._default_language,
        }
        response = self._call_places_nearby(**params)
        results = response.get("results") or []
        candidates: list[PlaceCandidate] = []
        for item in results:
            try:
                candidate = map_nearby_place_result(item)
                if candidate.place_id and candidate.name and candidate.location:
                    candidates.append(candidate)
            except (TypeError, ValueError, KeyError):
                continue
        return candidates[:limit]

    def get_travel_time(
        self,
        origin: OriginLike,
        destination: DestinationLike,
        mode: TravelMode,
        departure_time: Optional[datetime] = None,
    ) -> TravelTime:
        """
        Directions API로 도보/차량 이동 시간을 계산
        """
        origin_str = stringify_location(origin)
        destination_str = stringify_location(destination)

        directions_response = self._call_directions(
            origin=origin_str,
            destination=destination_str,
            mode=mode.value,
            departure_time=departure_time,
            language=self._default_language,
            region=self._region,
        )

        try:
            return map_directions_to_travel_time(
                directions_response=directions_response,
                mode=mode,
                origin=origin,
                destination=destination,
            )
        except ValueError as e:
            raise GoogleMapsError(f"Failed to compute travel time via Directions: {e}") from e

    def get_travel_time_matrix(
        self,
        origins: Sequence[OriginLike],
        destinations: Sequence[DestinationLike],
        mode: TravelMode,
        departure_time: Optional[datetime] = None,
    ) -> TravelTimeMatrix:
        """
        Distance Matrix API로 출발지들과 도착지들 사이의 도보/차량 이동 시간을 계산
        """
        if not origins or not destinations:
            raise ValueError("origins and destinations are required.")

        origin_strings = [stringify_location(origin) for origin in origins]
        destination_strings = [stringify_location(destination) for destination in destinations]

        matrix_response = self._call_distance_matrix(
            origins=origin_strings,
            destinations=destination_strings,
            mode=mode.value,
            departure_time=departure_time,
            language=self._default_language,
            region=self._region,
        )

        try:
            return map_distance_matrix_to_matrix(
                matrix_response=matrix_response,
                mode=mode,
                origins=origin_strings,
                destinations=destination_strings,
            )
        except Exception as e:
            raise GoogleMapsError(f"Failed to compute matrix via Distance Matrix: {e}") from e
