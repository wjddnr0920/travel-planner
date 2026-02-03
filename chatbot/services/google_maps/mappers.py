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
    loc = geometry.get("location", {}) or {}

    # lat/lng가 None이면 location을 None으로 설정
    lat = loc.get("lat")
    lng = loc.get("lng")
    location = LatLng(lat=float(lat), lng=float(lng)) if lat is not None and lng is not None else None

    return PlaceCandidate(
        name=place.get("name", ""),
        place_id=place.get("place_id", ""),
        formatted_address=place.get("formatted_address"),
        location=location,
    )


def map_directions_to_travel_time(
    directions: list[dict],
    mode: TravelMode,
    origin: Any = None,
    destination: Any = None,
) -> TravelTime:
    """
    directions 사용 시 alternatives 파라미터를 True로 설정하면 여러 루트가 결과로 나오는데,
    보통 첫번째 루트가 권장 루트이므로 첫번째 루트 기준으로 시간과 거리 계산
    """
    route = (directions or [None])[0]
    if not route:
        raise ValueError("Empty directions response.")

    leg = ((route.get("legs") or [None])[0]) if isinstance(route, dict) else None
    if not leg:
        raise ValueError("Directions response missing legs[0].")

    duration = (leg.get("duration") or {}).get("value")
    distance = (leg.get("distance") or {}).get("value")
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
    matrix: dict,
    mode: TravelMode,
    origins: list[str],
    destinations: list[str],
) -> TravelTimeMatrix:
    """
    distance_matrix의 return은 출발지들(origins)과 도착지들(destinations) 조합마다 이동 시간과 거리를 담는 2차원 리스트
      - row: 출발지
      - col: 도착지
    """
    starts = matrix.get("rows") or []
    items: list[list[Optional[TravelTime]]] = []

    for i, start in enumerate(starts):
        row_items: list[Optional[TravelTime]] = []
        goals = start.get("elements") or []
        for j, goal in enumerate(goals):
            if (goal.get("status") or "").upper() != "OK":
                row_items.append(None)
                continue

            duration = (goal.get("duration") or {}).get("value")
            distance = (goal.get("distance") or {}).get("value")
            if duration is None or distance is None:
                row_items.append(None)
                continue

            row_items.append(
                TravelTime(
                    mode=mode,
                    duration_sec=int(duration),
                    distance_m=int(distance),
                    provider="google",
                    origin=origins[i] if i < len(origins) else None,
                    destination=destinations[j] if j < len(destinations) else None,
                )
            )
        items.append(row_items)

    return TravelTimeMatrix(
        mode=mode,
        origins=origins,
        destinations=destinations,
        items=items,
        provider="google",
    )
