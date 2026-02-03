from __future__ import annotations

from datetime import datetime
from typing import Optional, Sequence

import googlemaps

from ...domain.models import (
    DestinationLike,
    GoogleMapsError,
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
    map_place_result,
)


class GoogleMapsService:
    """
    Encapsulates Google Maps API operations:
      - Places search
      - Directions travel time (walking / driving)
      - Distance Matrix travel time matrix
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
            raise ValueError("name is required for place search.")

        find_fields = list(fields) if fields is not None else ["place_id"]

        find_params = {
            "input": query,
            "input_type": "textquery",
            "language": language or self._default_language,
            "fields": find_fields
        }

        find_response = self._client.find_place(**find_params)
        candidates = find_response.get("candidates") or []

        if not candidates:
            raise GoogleMapsError(f"No candidates found for input='{query}'.")
        place_id = candidates[0].get("place_id")

        detail_params = {
        "place_id": place_id,
        "language": language or self._default_language,
        "fields": ["formatted_address", "name", "geometry", "place_id"],
        }

        detail_response = self._client.place(**detail_params)

        result = detail_response.get("result") or []
        place = map_place_result(result)

        # 정상적으로 검색됐거나 필수 파라미터에 데이터가 존재하는지 확인
        if not place or not (place.place_id and place.name and place.location):
            raise GoogleMapsError(f"Place results missing required fields for input='{query}'.")

        return [place]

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
        origin_arg = stringify_location(origin)
        dest_arg = stringify_location(destination)

        directions = self._client.directions(
            origin_arg,
            dest_arg,
            mode=mode.value,
            departure_time=departure_time,
            language=self._default_language,
            region=self._region,
        )

        try:
            return map_directions_to_travel_time(
                directions=directions,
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

        origin_strs = [stringify_location(o) for o in origins]
        dest_strs = [stringify_location(d) for d in destinations]

        matrix = self._client.distance_matrix(
            origins=origin_strs,
            destinations=dest_strs,
            mode=mode.value,
            departure_time=departure_time,
            language=self._default_language,
            region=self._region,
        )

        try:
            return map_distance_matrix_to_matrix(
                matrix=matrix,
                mode=mode,
                origins=origin_strs,
                destinations=dest_strs,
            )
        except Exception as e:
            raise GoogleMapsError(f"Failed to compute matrix via Distance Matrix: {e}") from e
