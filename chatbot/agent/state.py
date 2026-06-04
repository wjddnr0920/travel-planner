import operator
from typing import Annotated, Literal, Optional, TypedDict

# 사용자가 선택한 여행 pace를 코드 내부에서 일관되게 다루기 위한 타입.
# - tight: 빡빡하게 많이 보는 여행
# - relaxed: 여유 있게 적게 보는 여행
PaceType = Literal["tight", "relaxed"]


class TripForm(TypedDict, total=False):
    """
    웹 UI에서 넘어오는 '원본 입력 폼' 형태.

    이 구조는 사용자가 입력한 값을 거의 그대로 담기 때문에,
    값 검증/정규화가 되기 전 단계라는 점이 핵심이다.
    실제 계획 로직은 TripSpec(정규화 결과)을 기준으로 동작한다.
    """

    destination: str              # 필수: 여행 지역 (예: 도쿄, 오사카)
    duration: str                 # 필수: 여행 기간 텍스트 (예: 2박3일)
    styles: list[str]             # 필수: 여행 스타일 다중 선택
    pace: str                     # 필수: 일정 선호 텍스트
    desired_places: list[str]     # 선택: 가고 싶은 관광지
    hotel: Optional[str]          # 선택: 예약된 숙소


class TripSpec(TypedDict, total=False):
    """
    collect_user_info 노드에서 만든 정규화 입력.

    핵심 포인트:
    - duration 문자열(예: 2박3일)을 nights/days 정수로 변환한다.
    - pace를 tight/relaxed로 표준화해서 이후 노드가 단순해진다.
    """

    destination: str
    nights: int
    days: int
    styles: list[str]
    pace: PaceType
    desired_places: list[str]
    hotel: Optional[str]


class DraftDayGroup(TypedDict, total=False):
    """
    LLM이 만든 '일자별 관광지 묶음'.

    상세 시간표를 만드는 단계가 아니라,
    '어떤 날에 어떤 장소 묶음을 넣을지'까지만 다룬다.
    """

    day_index: int
    place_queries: list[str]
    reason: str


class DraftPlan(TypedDict, total=False):
    """
    여행 초안 생성 노드의 출력.
    """

    all_place_queries: list[str]      # 전체 관광지 쿼리(중복 제거)
    hotel_query: str                  # 확정 숙소 쿼리(미입력 시 LLM 제안)
    arrival_airport_query: str        # 도착 공항 쿼리(미입력 시 LLM 제안)
    departure_airport_query: str      # 출발 공항 쿼리(미입력 시 LLM 제안)
    day_groups: list[DraftDayGroup]   # day별 관광지 묶음
    rationale: str                    # 분배 근거


class PlaceRecord(TypedDict, total=False):
    """
    Places API 정규화 결과.

    place_registry는 place_id를 키로 사용하고,
    값은 이 PlaceRecord를 저장한다.
    """

    query: str
    place_id: str
    display_name: str
    lat: float
    lng: float
    place_type: Literal["hotel", "attraction"]


class DayRoute(TypedDict, total=False):
    """
    일자 내부 순서 최적화 입력 형태.
    """

    day_index: int
    hotel_place_id: str
    arrival_airport_place_id: str
    departure_airport_place_id: str
    stop_place_ids: list[str]


class OptimizedDayRoute(TypedDict, total=False):
    """
    일자 내부 순서 최적화 노드의 결과.
    """

    day_index: int
    ordered_place_ids: list[str]
    ordered_place_queries: list[str]  # 장소명(display name)
    reason: str


def merge_matrix_minutes_by_day(
    left: dict[int, dict[str, dict[str, Optional[int]]]],
    right: dict[int, dict[str, dict[str, Optional[int]]]],
) -> dict[int, dict[str, dict[str, Optional[int]]]]:
    """
    fan-in 시 day별 minutes matrix를 병합하기 위한 reducer.

    병렬 브랜치(일자별 optimize 노드)가 각각
    {day_index: matrix} 형태의 부분 결과를 반환하므로,
    최종 상태에서는 이를 하나의 dict로 합쳐야 한다.
    """

    merged: dict[int, dict[str, dict[str, Optional[int]]]] = {}
    if left:
        merged.update(left)
    if right:
        merged.update(right)
    return merged


class TripState(TypedDict, total=False):
    """
    Draft Planning Subgraph에서 사용하는 LangGraph 상태.

    설계 원칙:
    1) 노드별 중간 산출물을 명시적으로 분리한다.
       - 디버깅이 쉬워지고, 어느 단계에서 실패했는지 추적이 편해진다.
    2) 실패 정보를 상태에 기록한다.
       - failed_node + errors를 통해 UI/로그에서 원인 표시 가능.
    """

    trip_form: TripForm
    trip_spec: TripSpec

    draft_plan: DraftPlan

    place_registry: dict[str, PlaceRecord]
    place_query_to_id: dict[str, str]

    # fan-out으로 분기된 단일 일자 작업 입력
    day_route: DayRoute
    day_routes: list[DayRoute]
    optimized_day_routes: Annotated[list[OptimizedDayRoute], operator.add]

    # Route Matrix를 분 단위로 축약해 저장한 디버그 데이터.
    # key: day_index
    matrix_minutes_by_day: Annotated[
        dict[int, dict[str, dict[str, Optional[int]]]],
        merge_matrix_minutes_by_day,
    ]
    optimization_errors: Annotated[list[str], operator.add]

    status: Literal["in_progress", "failed", "completed"]
    failed_node: Optional[str]
    errors: list[str]
