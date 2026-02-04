from __future__ import annotations

from typing import Any, Optional

from ...domain.models import LatLng, PlaceCandidate, TravelMode, TravelTime, TravelTimeMatrix


def map_place_result(place: dict) -> PlaceCandidate:
    """
    places API 중 place 함수의 딕셔너리 결과를 PlaceCandidate 모델로 변환하는 함수

    Note: API 응답이 불완전할 수 있어 방어적으로 처리.
          필수 필드 검증은 service 레이어에서 수행.
    """
    geometry = place.get("geometry", {}) or {}
    location_data = geometry.get("location", {}) or {}

    # lat/lng가 None이면 location을 None으로 설정
    lat = location_data.get("lat")
    lng = location_data.get("lng")
    location = LatLng(lat=float(lat), lng=float(lng)) if lat is not None and lng is not None else None

    return PlaceCandidate(
        name=place.get("name", ""),
        place_id=place.get("place_id", ""),
        formatted_address=place.get("formatted_address"),
        location=location,
    )


def map_nearby_place_result(place: dict) -> PlaceCandidate:
    """
    places_nearby API의 results[] 항목을 PlaceCandidate로 변환.

    nearby 응답에는 formatted_address 대신 vicinity가 올 수 있으므로
    formatted_address가 없으면 vicinity를 사용한다.
    """
    geometry = place.get("geometry", {}) or {}
    location_data = geometry.get("location", {}) or {}
    lat = location_data.get("lat")
    lng = location_data.get("lng")
    location = LatLng(lat=float(lat), lng=float(lng)) if lat is not None and lng is not None else None

    formatted_address = place.get("formatted_address") or place.get("vicinity")

    return PlaceCandidate(
        name=place.get("name", ""),
        place_id=place.get("place_id", ""),
        formatted_address=formatted_address,
        location=location,
    )


def map_directions_to_travel_time(
    directions_response: list[dict],
    mode: TravelMode,
    origin: Any = None,
    destination: Any = None,
) -> TravelTime:
    """
    Directions API 응답을 TravelTime 모델로 변환.

    directions 사용 시 alternatives 파라미터를 True로 설정하면 여러 루트가 결과로 나오는데,
    보통 첫번째 루트가 권장 루트이므로 첫번째 루트 기준으로 시간과 거리 계산
    """
    first_route = (directions_response or [None])[0]
    if not first_route:
        raise ValueError("Empty directions response.")

    first_leg = ((first_route.get("legs") or [None])[0]) if isinstance(first_route, dict) else None
    if not first_leg:
        raise ValueError("Directions response missing legs[0].")

    duration = (first_leg.get("duration") or {}).get("value")
    distance = (first_leg.get("distance") or {}).get("value")
    if duration is None or distance is None:
        raise ValueError("Directions leg missing duration/distance value.")

    return TravelTime(
        mode=mode,
        duration_sec=int(duration),
        distance_m=int(distance),
        origin=origin,
        destination=destination,
        provider="google",
    )


def map_distance_matrix_to_matrix(
    matrix_response: dict,
    mode: TravelMode,
    origins: list[str],
    destinations: list[str],
) -> TravelTimeMatrix:
    """
    Distance Matrix API 응답을 TravelTimeMatrix 모델로 변환.

    출발지들(origins)과 도착지들(destinations) 조합마다 이동 시간과 거리를 담는 2차원 리스트
      - row (i): 출발지 인덱스
      - col (j): 도착지 인덱스
    """
    origin_rows = matrix_response.get("rows") or []
    travel_time_matrix: list[list[Optional[TravelTime]]] = []

    for i, origin_row in enumerate(origin_rows):
        travel_times_row: list[Optional[TravelTime]] = []
        destination_elements = origin_row.get("elements") or []

        for j, element in enumerate(destination_elements):
            if (element.get("status") or "").upper() != "OK":
                travel_times_row.append(None)
                continue

            duration = (element.get("duration") or {}).get("value")
            distance = (element.get("distance") or {}).get("value")
            if duration is None or distance is None:
                travel_times_row.append(None)
                continue

            travel_times_row.append(
                TravelTime(
                    mode=mode,
                    duration_sec=int(duration),
                    distance_m=int(distance),
                    provider="google",
                    origin=origins[i] if i < len(origins) else None,
                    destination=destinations[j] if j < len(destinations) else None,
                )
            )
        travel_time_matrix.append(travel_times_row)

    return TravelTimeMatrix(
        mode=mode,
        origins=origins,
        destinations=destinations,
        items=travel_time_matrix,
        provider="google",
    )
