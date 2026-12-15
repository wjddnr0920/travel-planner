"""A·B·C 그래프와 날짜별 서브그래프의 State, 단계별 입력·출력.

- A(장소 계획): 여행 입력 → 요청 장소·도시·관광지·숙소·공항
- B(동선 계획): 여행 입력 일부 + 장소 문서(일차별 관광지·숙소·공항) → 일차별 입력, 날짜별 계획, 여행 전체 음식점 배정
- C(시간표): B의 배정 결과 → 날짜별 교통 조회·시간표

B·C는 지정한 일차만 계산할 수 있고, 출력에는 계산한 일차의 결과만 담긴다.

`operator.add`로 누적하는 필드는 병렬 노드·날짜별 작업의 결과를 모은다.
매 실행이 새 State로 시작하므로 이전 실행 결과가 남지 않는다.
"""

import operator
from datetime import date, time
from typing import Annotated, Literal

from typing_extensions import TypedDict

from backend.models.places import (
    ArrivalAirportInfo,
    DayCityPlan,
    DayPlaces,
    DayPlacePlan,
    DepartureAirportInfo,
    GoogleMapsPlace,
    HotelInfo,
    RequestedPlace,
    RequestedPlaceCity,
    RequestedPlaceExclusion,
    RequestedPlaceVisit,
)
from backend.models.routes import (
    AssignedDailyPlan,
    DailyPlanResult,
    DailyRouteInput,
    FailedDay,
    PlaceOpeningHours,
    PlaceStayTime,
    PlaceVisitDetails,
    RestaurantCandidate,
    RestaurantDetails,
    RouteOptimizationResult,
    SelectedMeal,
)
from backend.models.schedule import DailyRouteResult, ScheduleBlock, TransitLeg
from backend.models.trip_days import TripDay
from backend.models.trip_input import SelectedPlace


# A(장소 계획)
class PlaceStageState(TypedDict, total=False):
    # 입력 데이터
    entry_date: date
    entry_time: time
    departure_date: date
    departure_time: time

    prefecture: str
    pace: Literal["널널", "빼곡"]
    style: Literal["근교 위주", "도시 위주", "균형 있게"]

    daily_start_time: time
    daily_end_time: time

    visit_places: list[SelectedPlace]
    reserved_hotel: SelectedPlace | None
    entry_airport_code: str | None
    departure_airport_code: str | None

    # 입력 초기화 노드가 생성
    trip_days: list[TripDay]
    requested_places: list[RequestedPlace]

    # 요청 장소 제외 기록. 도시 계획·관광지 계획 단계가 각자 추가
    requested_place_exclusions: Annotated[list[RequestedPlaceExclusion], operator.add]

    # 도시 계획 노드가 생성
    day_city_plans: list[DayCityPlan]
    hotel_area: str
    hotel_reason: str
    requested_place_cities: list[RequestedPlaceCity]

    # 관광지 계획 노드가 생성
    day_place_plans: list[DayPlacePlan]
    requested_place_visits: list[RequestedPlaceVisit]

    # Place ID 매핑 노드가 생성
    google_maps_places: list[GoogleMapsPlace]

    # 호텔 검색 노드가 생성
    hotel_info: HotelInfo

    # 공항 선정 노드가 생성
    arrival_airport_info: ArrivalAirportInfo
    departure_airport_info: DepartureAirportInfo


class PlaceStageOutput(TypedDict):
    # 요청 장소는 단계별 처리 기록을 그대로 보존한다.
    # 최종 포함 여부는 B 결과의 optimized_route(방문·제외 목록)를 기준으로 판단한다.
    requested_places: list[RequestedPlace]
    requested_place_cities: list[RequestedPlaceCity]
    requested_place_visits: list[RequestedPlaceVisit]
    requested_place_exclusions: list[RequestedPlaceExclusion]

    day_city_plans: list[DayCityPlan]
    hotel_area: str
    hotel_reason: str

    day_place_plans: list[DayPlacePlan]
    google_maps_places: list[GoogleMapsPlace]

    hotel_info: HotelInfo
    arrival_airport_info: ArrivalAirportInfo
    departure_airport_info: DepartureAirportInfo


# A 노드의 부분 상태 업데이트. 각 노드는 담당 결과만 반환한다
class CityPlanningUpdate(TypedDict):
    day_city_plans: list[DayCityPlan]
    hotel_area: str
    hotel_reason: str
    requested_place_cities: list[RequestedPlaceCity]
    requested_place_exclusions: list[RequestedPlaceExclusion]


class PlacePlanningUpdate(TypedDict):
    day_place_plans: list[DayPlacePlan]
    requested_place_visits: list[RequestedPlaceVisit]
    requested_place_exclusions: list[RequestedPlaceExclusion]


class PlaceIdMappingUpdate(TypedDict):
    google_maps_places: list[GoogleMapsPlace]


class HotelPlanningUpdate(TypedDict):
    hotel_info: HotelInfo


class AirportPlanningUpdate(TypedDict):
    arrival_airport_info: ArrivalAirportInfo
    departure_airport_info: DepartureAirportInfo


# B(동선 계획)
class RouteStageInput(TypedDict):
    # 직접 일정이면 True: 장소 문서의 방문할 곳을 모두 요청 장소로 넘긴다(장소의 식당은 두 일정 모두 고정 끼니)
    manual: bool

    # 여행 입력 중 일차별 입력 구성에 쓰는 값(AI 계획과 직접 일정이 같은 형식, RoutePlanningInput)
    entry_date: date
    entry_time: time
    departure_date: date
    departure_time: time
    pace: Literal["널널", "빼곡"]
    daily_start_time: time
    daily_end_time: time

    # 확정된 장소 문서의 일차별 관광지와 숙소·공항
    day_places: list[DayPlaces]
    hotel_info: HotelInfo
    arrival_airport_info: ArrivalAirportInfo
    departure_airport_info: DepartureAirportInfo

    # 이번 실행에서 계획할 일차. 날짜를 지정하지 않은 실행이면 모든 일차
    days: list[int]
    # 다시 계산하지 않는 날의 음식점 배정 결과. 식당 중복을 줄이는 사용 횟수 계산에만 쓴다
    kept_assigned_plans: list[AssignedDailyPlan]
    # 이번에 다시 계산하는 날의 예전 배정 결과. 사용자가 고른(고정한) 식당을 지키는 데만 쓴다
    replaced_assigned_plans: list[AssignedDailyPlan]


class RouteStageState(RouteStageInput, total=False):
    # 일차별 동선 입력 구성 노드가 생성
    daily_route_inputs: list[DailyRouteInput]

    # 날짜별 계획 결과와 실패한 날을 누적하고, 수집 노드가 일차순으로 정렬
    daily_plan_results: Annotated[list[DailyPlanResult], operator.add]
    daily_plan_failures: Annotated[list[FailedDay], operator.add]
    daily_plans: list[DailyPlanResult]
    failed_route_days: list[FailedDay]

    # 여행 전체 음식점 배정 노드가 생성. 실패한 날은 포함하지 않는다
    assigned_daily_plans: list[AssignedDailyPlan]


class RouteStageOutput(TypedDict):
    daily_route_inputs: list[DailyRouteInput]
    assigned_daily_plans: list[AssignedDailyPlan]
    failed_route_days: list[FailedDay]


class DailyRouteInputsUpdate(TypedDict):
    daily_route_inputs: list[DailyRouteInput]


# C(시간표)
class ScheduleStageInput(TypedDict):
    assigned_daily_plans: list[AssignedDailyPlan]


class ScheduleStageState(ScheduleStageInput, total=False):
    # 날짜별 시간표 결과와 실패한 날을 누적하고, 수집 노드가 일차순으로 정렬
    daily_route_results: Annotated[list[DailyRouteResult], operator.add]
    daily_schedule_failures: Annotated[list[FailedDay], operator.add]
    daily_routes: list[DailyRouteResult]
    failed_schedule_days: list[FailedDay]


class ScheduleStageOutput(TypedDict):
    daily_routes: list[DailyRouteResult]
    failed_schedule_days: list[FailedDay]


# 날짜별 서브그래프. 각 실행의 상태는 독립적이다
class DailyPlanState(TypedDict, total=False):
    daily_input: DailyRouteInput

    # 병렬 노드가 각각 작성
    stay_times: dict[str, PlaceStayTime]
    place_opening_hours: dict[str, PlaceOpeningHours]
    restaurant_candidates: dict[str, list[RestaurantCandidate]]
    restaurant_details: dict[str, RestaurantDetails]
    # 고정 끼니 식당의 상세(Google Place ID별, 그날 영업 구간 포함). 음식점 후보 수집 노드가 함께 작성
    fixed_restaurants: dict[str, RestaurantDetails]

    # 체류 시간과 영업시간을 합친 결과
    place_details: dict[str, PlaceVisitDetails]
    optimized_route: RouteOptimizationResult


class DailyScheduleState(TypedDict, total=False):
    daily_input: DailyRouteInput
    place_details: dict[str, PlaceVisitDetails]
    optimized_route: RouteOptimizationResult
    selected_meals: list[SelectedMeal]

    # 구간별 교통 조회 결과. 고른 경로와 함께 조회한 경로 전체(transit.routes)도 들어 있다
    transit_legs: list[TransitLeg]
    daily_schedule: list[ScheduleBlock]


# 날짜별 작업(Send)의 입력
class DailyRouteWorkerInput(TypedDict):
    daily_input: DailyRouteInput


class DailyScheduleWorkerInput(TypedDict):
    assigned_plan: AssignedDailyPlan
