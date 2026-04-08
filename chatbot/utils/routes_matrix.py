from typing import Any, Dict, List, Optional


def parse_duration_seconds(duration: Optional[str]) -> Optional[int]:
    """
    Routes API duration은 보통 '537s' 같이 초 단위 문자열로 온다.
    이를 int 초(second)로 변환한다.
    """
    if not duration:
        return None
    if duration.endswith("s"):
        return int(duration[:-1])
    return int(duration)


def _extract_place_id(item: Any) -> Optional[str]:
    """
    origin/destination 원소에서 placeId를 안전하게 읽는다.

    입력 원소가 dict일 수도 있고(Python 일반 객체),
    Pydantic 모델일 수도 있어서 두 케이스를 모두 지원한다.
    """

    if isinstance(item, dict):
        place_id = item.get("placeId") or item.get("place_id")
        return str(place_id) if place_id else None

    # pydantic/일반 객체에서 속성 접근
    place_id = getattr(item, "placeId", None)
    if place_id:
        return str(place_id)

    # pydantic v2 model_dump 지원
    model_dump = getattr(item, "model_dump", None)
    if callable(model_dump):
        dumped = model_dump()
        place_id = dumped.get("placeId") or dumped.get("place_id")
        return str(place_id) if place_id else None

    return None


def to_placeid_matrix(
    origins: List[Dict[str, Any]],
    destinations: List[Dict[str, Any]],
    elements: List[Dict[str, Any]],
    *,
    include_raw: bool = False,
) -> Dict[str, Dict[str, Dict[str, Any]]]:
    """
    computeRouteMatrix의 element 리스트를 placeId 기반 2중 dict로 재인덱싱한다.

    반환 형태:
      matrix[origin_place_id][destination_place_id] = {
        "distance_m": int|None,
        "duration_s": int|None,
        "condition": str|None,
        "status": dict,
        (옵션) "raw": element 원본
      }

    include_raw=True이면 디버깅을 위해 원본 element도 같이 넣는다.
    """

    # 1) index -> placeId 변환을 위해 요청에 넣었던 origin/destination 리스트에서 placeId 목록을 뽑는다.
    origin_ids = [place_id for item in origins if (place_id := _extract_place_id(item))]
    dest_ids = [place_id for item in destinations if (place_id := _extract_place_id(item))]

    # Route Matrix element의 originIndex/destinationIndex가 정상 매핑되려면
    # origin/destination placeId 목록 길이가 요청 길이와 동일해야 한다.
    if len(origin_ids) != len(origins) or len(dest_ids) != len(destinations):
        raise ValueError("origins/destinations에 placeId가 없는 항목이 포함되어 있습니다.")

    # 2) 결과 dict 초기화 (origin 키는 미리 만들어둔다)
    matrix: Dict[str, Dict[str, Dict[str, Any]]] = {oid: {} for oid in origin_ids}

    # 3) element를 순회하면서 originIndex/destinationIndex를 placeId로 바꿔서 저장
    for e in elements:
        oi = e.get("originIndex")
        di = e.get("destinationIndex")
        if oi is None or di is None:
            # index가 없으면 스킵
            continue

        o_place = origin_ids[oi]
        d_place = dest_ids[di]

        cell = {
            "distance_m": e.get("distanceMeters"),
            "duration_s": parse_duration_seconds(e.get("duration")),
            "condition": e.get("condition"),
            "status": e.get("status", {}),
        }
        if include_raw:
            cell["raw"] = e

        matrix[o_place][d_place] = cell

    return matrix
