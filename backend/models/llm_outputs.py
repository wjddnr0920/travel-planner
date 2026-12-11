"""LLM 구조화 출력 모델.

필드 설명은 구조화 출력의 JSON 스키마로 LLM에 전달되므로, 바꾸면 응답이 달라질 수 있다.

- 도시·관광지·공항 선정: `CityPlanningResult`, `PlacePlanningResult`, `AirportSelectionResult`
- 관람 시간 조사: `StayTimeResult`
- 동선 최적화(번호 기반): `RouteOrderResponse`, `MealPlanResponse`, `ExcludedPlaceResponse`,
  고정 끼니가 있는 날의 `FixedRouteOrderResponse`, `FixedMealPlanResponse`
- 교통 조회 해석: `TransitCandidate`, `TransitCandidates`, `TransitDurationResult`
- 식당 후기 다듬기: `PolishedReview`, `PolishedReviewsResult`
"""

from datetime import datetime, time
from typing import Literal

from pydantic import BaseModel, Field

from backend.models.places import (
    DayCityPlan,
    DayPlacePlan,
    RequestedPlaceCity,
    RequestedPlaceVisit,
)
from backend.models.routes import UnallocatedMeal


# 도시·관광지·공항 선정
class RequestedPlaceExclusionResponse(BaseModel):
    request_id: str = Field(description="요청 장소 번호. 예: R1")
    reason: str = Field(
        min_length=1,
        description="요청 장소를 일정에서 제외한 구체적인 이유",
    )


class CityPlanningResult(BaseModel):
    day_city_plans: list[DayCityPlan] = Field(description="일차별 여행 도시 계획")
    hotel_area: str = Field(description="전체 여행 일정에서 권장하는 숙박 권역")
    hotel_reason: str = Field(description="숙박 권역을 선정한 이유. 사용자 화면에 그대로 보이므로 해요체로 작성한다")

    # 모든 요청 장소는 두 목록 중 정확히 한 곳에 작성
    requested_place_cities: list[RequestedPlaceCity] = Field(
        description="일정에 포함한 사용자 요청 장소와 그 장소가 위치한 도시",
    )
    excluded_requested_places: list[RequestedPlaceExclusionResponse] = Field(
        description="도시 계획에서 제외한 사용자 요청 장소와 제외 이유",
    )


class PlacePlanningResult(BaseModel):
    day_place_plans: list[DayPlacePlan] = Field(description="일차별 관광지 계획")

    # 도시가 정해진 요청 장소는 두 목록 중 정확히 한 곳에 작성
    requested_place_visits: list[RequestedPlaceVisit] = Field(
        description="일차에 배정한 사용자 요청 장소",
    )
    excluded_requested_places: list[RequestedPlaceExclusionResponse] = Field(
        description="관광지 계획에서 제외한 사용자 요청 장소와 제외 이유",
    )


class AirportSelectionResult(BaseModel):
    arrival_airport_code: str = Field(
        description="제공된 공항 후보 중 선택한 일본 입국 공항 코드"
    )
    departure_airport_code: str = Field(
        description="제공된 공항 후보 중 선택한 일본 출국 공항 코드"
    )


# 빈 활동 채우기
class PlaceActivityResponse(BaseModel):
    place_number: int = Field(ge=1, description="관광지 번호")
    planned_activity: str = Field(
        min_length=1,
        description=(
            "관광지에서 할 활동과 관람 범위. 사용자 화면에 그대로 보이므로 해요체로 작성한다. "
            "관광지까지 가는 이동과 로프웨이·케이블카·등산로 이동은 쓰지 않는다."
        ),
    )


class ActivityFillingResult(BaseModel):
    activities: list[PlaceActivityResponse] = Field(description="관광지 번호마다 하나씩 작성한 활동")


# 관람 시간 조사
class StayTimeResult(BaseModel):
    minutes: int = Field(
        ge=1,
        description="관광지 관람 시간(분)",
    )
    reason: str = Field(
        description="관람 시간을 정한 간단한 근거",
    )


# 동선 최적화
class MealPlanResponse(BaseModel):
    meal_type: Literal["lunch", "dinner"]

    after_visit_count: int = Field(
        ge=0,
        description=(
            "최적화된 방문 목록에서 몇 곳을 방문한 뒤 식사하는지. "
            "0은 첫 관광지 방문 전, 방문 수와 같으면 마지막 관광지 방문 후"
        ),
    )

    anchor_place_number: int = Field(
        ge=0,
        description="음식점 검색 기준 장소 번호. 식사 바로 앞 장소나 바로 뒤 장소의 번호만 가능하다",
    )

    estimated_start_time: time = Field(
        description="일본 현지 예상 식사 시작 시각. HH:MM 형식",
    )


class ExcludedPlaceResponse(BaseModel):
    stop_number: int = Field(ge=1)
    reason: str = Field(min_length=1)


class RouteOrderResponse(BaseModel):
    ordered_stop_numbers: list[int]
    excluded_places: list[ExcludedPlaceResponse]
    meal_plans: list[MealPlanResponse]
    unallocated_meals: list[UnallocatedMeal]
    reason: str = Field(
        description=(
            "방문 순서와 식사 위치를 정한 이유. "
            "권장 순서를 그대로 따른 경우에도 작성"
        ),
    )


# 직접 일정의 고정 끼니가 있는 날의 동선 응답. 식사마다 어느 고정 식당인지 적는다(AI 계획의 응답 형식은 그대로)
class FixedMealPlanResponse(MealPlanResponse):
    fixed_meal_number: int | None = Field(
        description="[고정 식사]의 고정 식사 번호. 고정 식당이 아닌 식사는 null",
    )


class FixedRouteOrderResponse(RouteOrderResponse):
    meal_plans: list[FixedMealPlanResponse]


# 교통 조회 해석
class TransitCandidate(BaseModel):
    departure_at: datetime | None = Field(
        description="화면에 표시된 출발 일시. 일본 현지 시각(+09:00). 미표시 시 null"
    )
    arrival_at: datetime | None = Field(
        description="화면에 표시된 도착 일시. 일본 현지 시각(+09:00). 미표시 시 null"
    )
    duration_minutes: int | None = Field(
        description="화면에 표시된 전체 소요 시간(분). 미표시 시 null"
    )
    walking_only: bool = Field(description="경로 전체가 도보이면 true")
    route_summary: str = Field(description="해당 경로의 주요 교통수단과 노선")


class TransitCandidates(BaseModel):
    routes: list[TransitCandidate] = Field(
        description="화면에 표시된 순서대로 정리한 전체 경로. 조회 실패 시 빈 목록"
    )


class TransitDurationResult(BaseModel):
    success: bool = Field(
        description="화면에서 경로 전체 소요 시간을 확인했으면 true"
    )
    duration_minutes: int | None = Field(
        default=None,
        gt=0,
        description="표시된 경로 중 가장 짧은 전체 소요 시간(분)"
    )
    route_summary: str = Field(
        description="선택한 경로와 화면의 소요 시간 또는 실패 이유"
    )


# 식당 후기 다듬기
class PolishedReview(BaseModel):
    review_number: int = Field(ge=1, description="후기 번호")
    text: str = Field(
        min_length=1,
        description="다듬은 후기 문장. '~다는 후기예요.'나 '~라는 후기예요.'로 끝나는 한 문장",
    )


class PolishedReviewsResult(BaseModel):
    reviews: list[PolishedReview] = Field(description="받은 후기마다 하나씩 다듬은 결과")
