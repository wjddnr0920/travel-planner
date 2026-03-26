from typing import Literal, TypedDict, Optional

class TripSpec(TypedDict, total=False):
    """
    여행 정보
    """
    destination: str                   # 여행지
    start_date: str                    # 시작일
    end_date: str                      # 종료일
    nights: int                        # 몇박
    days: int                          # 여행 기간
    styles: list[str]                  # 힐링, 자연, 관광지 필수...
    pace: Literal["tight", "relaxed"]  # 빡세게, 널널하게
    must_visit_queries: list[str]      # 사용자가 제공한 관광지
    hotel_query: Optional[str]         # 숙소

class PlaceRecord(TypedDict, total=False):
    """
    장소 정보
    """
    place_id: str       # 구글 맵의 place_id
    display_name: str   # 장소명
    lat: float          # 위도
    lng: float          # 경도

class ItineraryItem(TypedDict, total=False):
    """
    일정 정보
    """
    item_id: str                   # 관광지 고유 ID
    day_index: int                 # 날짜(1일차, 2일차...)
    order: int
    place_id: str
    source: Literal["ai", "user"]
    locked: bool

class TransitLeg(TypedDict, total=False):
    """
    대중교통 경로 정보
    """
    leg_id: str                     # 경로 고유 ID
    day_index: int                  # 날짜(1일차, 2일차...)
    from_item_id: str               # 출발지 고유 ID(ItineraryItem의 item_id)
    to_item_id: str                 # 도착지 고유 ID(ItineraryItem의 item_id)
    provider: Literal["navitime"]
    duration_min: int               # 소요시간(분)
    fare: int                       # 요금
    summary: str                    # 요약
    geojson: dict                   # 구글맵에 경로 시각화를 위한 geojson 정보

class UIAction(TypedDict, total=False):
    """
    일정 수정 UI 
    """
    type: str           # add_place(장소 추가) / remove_place(장소 삭제) / move_place(장소 이동) / finalize(수정 종료) ...
    payload: dict

class TripState(TypedDict, total=False):
    trip_spec: TripSpec  # 여행 정보
    place_registry: dict[str, PlaceRecord]  # 장소 정보
    candidate_place_ids: list[str]
    itinerary_items: list[ItineraryItem]  # 일정 정보
    custom_days: list[int]  # UI에서 수정할 날짜
    custom_legs: list[str]  # UI에서 수정할 동선(경로)
    evaluation: dict
    map_payload: dict
    transit_legs: dict[str, TransitLeg]  # 대중교통 경로 정보
    pending_action: Optional[UIAction]
    final_confirmed: bool