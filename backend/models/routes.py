"""B(동선 계획) 단계의 일차 입력·관광지 정보·동선·음식점 모델.

- `RoutePlace`, `FixedMeal`, `DailyRouteInput`: 관광지·호텔·공항·음식점 공통 장소, 장소에 고른 고정 끼니, 하루 입력
- `PlaceStayTime`, `PlaceOpeningHours`, `PlaceVisitDetails`: 관광지별 관람 시간·영업시간
- `MealPlan`, `ExcludedPlace`, `UnallocatedMeal`, `RouteOptimizationResult`: ID 기반 동선·식사 슬롯과 제외·배치 불가 사유
- `meal_neighbors`: 식사 위치의 바로 앞·뒤 장소(식사 검색 기준 장소가 될 수 있는 곳)
- `RestaurantCandidate`, `RestaurantDetails`, `RestaurantOption`, `SelectedMeal`: 음식점 후보·상세·선택
- `MealFit`, `RestaurantCandidateGroup`, `RestaurantCandidateItem`: 음식점 후보 조회 API의 식사 판정·후보 묶음·항목
- `DailyPlanResult`, `AssignedDailyPlan`: 날짜별 계획 결과와 여행 전체 음식점 배정 결과
- `FailedDay`: 날짜별 처리에 실패한 일차와 이유(B·C 공통)
"""

from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, Field

from backend.models.restaurants import Sentiment
from backend.rules import DEPARTURE_AIRPORT_ARRIVAL_HOURS, ENTRY_AIRPORT_EXIT_HOURS


class RoutePlace(BaseModel):
    place_type: Literal["attraction", "hotel", "airport", "restaurant"] = Field(
        description="장소 종류"
    )

    place_name: str = Field(min_length=1)
    place_id: str = Field(min_length=1)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    address: str = Field(min_length=1)

    city: str | None = Field(
        default=None,
        description="관광지가 속한 도시. 호텔·공항은 생략 가능",
    )

    planned_activity: str | None = Field(
        default=None,
        description="관광지에서 수행할 활동과 관람 범위. 호텔·공항은 생략",
    )

    request_id: str | None = Field(
        default=None,
        description="사용자 요청 장소이면 요청 장소 번호. 그 외 관광지·호텔·공항·음식점은 None",
    )


class FixedMeal(BaseModel):
    # 사용자가 장소에 고른 끼니 식당. 점심·저녁 중 언제, 어느 장소 옆에서 먹을지는 동선 최적화가 식당 위치를 보고 정한다
    place: RoutePlace = Field(description="식당(장소 종류 restaurant)")
    restaurant_id: str | None = Field(description="DB 음식점 고유 ID. 지도·검색으로 고른 식당(DB에 없음)은 None")
    category: str | None = Field(description="음식 종류. 지도·검색으로 고른 식당은 None")


class DailyRouteInput(BaseModel):
    day: int = Field(
        ge=1,
        description="여행 일차",
    )
    travel_date: date = Field(
        description="해당 일차의 실제 날짜",
    )

    pace: Literal["널널", "빼곡"] = Field(
        description="사용자가 원하는 여행 페이스"
    )
    # 이동만 하는 날은 공항 출발·도착 마감이 자정을 넘어 다른 날짜가 될 수 있어 일시로 둔다
    start_at: datetime = Field(
        description=(
            "해당 날짜의 일정 시작 일시(현지 시각). "
            f"입국일에는 입국 {ENTRY_AIRPORT_EXIT_HOURS}시간 후 공항 출발 일시"
        ),
    )
    end_by: datetime = Field(
        description=(
            "해당 날짜의 일정 종료 한계 일시(현지 시각). "
            f"출국일에는 출국 {DEPARTURE_AIRPORT_ARRIVAL_HOURS}시간 전 공항 도착 일시"
        ),
    )
    city_order: list[str] = Field(
        description=(
            "도시 계획 단계의 권장 방문 순서. 동선 최적화에서는 참고 정보로 사용"
        ),
    )

    start: RoutePlace = Field(
        description="고정 출발 장소",
    )
    stops: list[RoutePlace] = Field(
        description="해당 일차에 방문할 관광지 목록. 순서는 아직 최적화되지 않음",
    )
    end: RoutePlace = Field(
        description="고정 도착 장소",
    )

    end_time_is_strict: bool = Field(
        default=False,
        description="종료 시각이 필수 마감이면 True, 권장 시각이면 False",
    )
    move_only: bool = Field(
        default=False,
        description="활동 가능 시간이 없어 관광·식사 없이 공항↔숙소 이동만 하는 날이면 True",
    )
    # 아래 두 칸은 기본값이면 이 칸이 생기기 전 동선 입력과 비교해도 같다(요청 장소 표시는 직접 일정만, 고정 끼니는 식당을 넣은 날만)
    user_chosen_stops: bool = Field(
        default=False,
        description="직접 일정이면 True. 방문할 곳을 모두 사용자가 골라 요청 장소로 다룬다",
    )
    fixed_meals: list[FixedMeal] = Field(
        default_factory=list,
        description="사용자가 장소에 고른 끼니 식당(두 일정 모두). 그날 끼니 수 이하다",
    )


# 관광지별 관람 시간·영업시간
class PlaceStayTime(BaseModel):
    stay_minutes: int = Field(
        ge=1,
        description="10분 단위로 올림한 관람 시간(분)",
    )
    stay_reason: str = Field(
        description="관람 시간 산정 근거",
    )


class PlaceOpeningHours(BaseModel):
    opening_hours: str | None = Field(
        default=None,
        description="여행 날짜의 요일에 해당하는 정규 영업시간",
    )
    weekday_descriptions: list[str] | None = Field(
        default=None,
        description="Google Places weekdayDescriptions 원본 배열",
    )
    opening_intervals: list[tuple[int, int]] | None = Field(
        default=None,
        description="여행 날짜 0시 기준 분 단위 영업 구간(자정을 넘기면 끝이 1,440보다 큼). 영업시간을 모르면 None",
    )


class PlaceVisitDetails(BaseModel):
    stay_minutes: int = Field(
        ge=1,
        description="10분 단위로 올림한 관람 시간(분)",
    )
    stay_reason: str = Field(
        description="관람 시간 산정 근거",
    )
    opening_hours: str | None = Field(
        default=None,
        description="여행 날짜의 요일에 해당하는 정규 영업시간",
    )
    weekday_descriptions: list[str] | None = Field(
        default=None,
        description="Google Places weekdayDescriptions 원본 배열",
    )
    opening_intervals: list[tuple[int, int]] | None = Field(
        default=None,
        description=(
            "여행 날짜 0시 기준 분 단위 영업 구간(자정을 넘기면 끝이 1,440보다 큼). "
            "영업시간을 모르거나 이 칸이 생기기 전에 만든 동선이면 None"
        ),
    )


# 동선과 식사 슬롯
class MealPlan(BaseModel):
    meal_type: Literal["lunch", "dinner"]
    after_visit_count: int = Field(ge=0)
    anchor_place_id: str
    estimated_start_time: time
    duration_minutes: int = Field(gt=0)
    fixed_place_id: str | None = Field(
        default=None,
        description="고정 끼니이면 그 식당의 Google Place ID. 아니면(빈 끼니) None",
    )


def meal_neighbors[T](order: list[T], after_visit_count: int, start: T, end: T) -> tuple[T, T]:
    """식사 위치의 바로 앞 장소와 바로 뒤 장소. 식사의 검색 기준 장소는 이 둘 중 하나여야 한다.

    바로 앞은 직전에 방문한 관광지(첫 관광지 전이면 출발 장소), 바로 뒤는 다음에 방문할 관광지(마지막 관광지 뒤면 도착 장소)다.
    B 응답(장소 번호)과 동선 편집(장소 ID) 검증이 함께 쓴다. after_visit_count는 0~len(order) 안의 값이어야 한다.
    """
    before = start if after_visit_count == 0 else order[after_visit_count - 1]
    after = end if after_visit_count == len(order) else order[after_visit_count]
    return before, after


class ExcludedPlace(BaseModel):
    place_id: str
    reason: str


class UnallocatedMeal(BaseModel):
    meal_type: Literal["lunch", "dinner"]
    reason: str = Field(
        min_length=1,
        description="포함 대상 식사를 배치하지 못한 이유",
    )


class RouteOptimizationResult(BaseModel):
    ordered_place_ids: list[str]
    meal_plans: list[MealPlan] = Field(default_factory=list)
    excluded_places: list[ExcludedPlace] = Field(default_factory=list)
    unallocated_meals: list[UnallocatedMeal] = Field(default_factory=list)
    reason: str


# 음식점 후보·상세·선택
class RestaurantCandidate(BaseModel):
    restaurant_id: str
    distance_m: float = Field(ge=0)


class RestaurantDetails(BaseModel):
    restaurant_id: str | None = Field(
        description="DB 음식점 고유 ID. 지도에서 직접 지정한 식당(DB에 없음)은 None",
    )
    google_place_id: str = Field(
        min_length=1,
        description="Google Place ID. DB에서 NOT NULL·UNIQUE로 보장",
    )
    name: str
    label: str | None = None
    category: str | None = Field(
        default=None,
        description="음식 종류(restaurant_categories의 name). 지도에 찍는 그림을 고른다. 지도에서 직접 지정한 식당은 None",
    )

    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    address: str = Field(min_length=1)

    # 여행 날짜 0시 기준 분 단위 영업 구간
    # None: 미확인(DB 미수집 또는 Google 영업시간 정보 없음)
    # []: 해당 날짜에 영업 구간 없음
    # 예: [(660, 900), (1020, 1260)]
    #     11:00~15:00, 17:00~21:00
    opening_intervals: list[tuple[int, int]] | None = None


class RestaurantOption(BaseModel):
    restaurant: RestaurantDetails
    distance_m: float = Field(
        ge=0,
        description="식사 기준 장소에서 음식점까지의 직선거리(m)",
    )


# 식사 시간 내내 영업(open), 영업시간 미확인(unknown), 식사 시간에 영업하지 않음(closed)
MealFit = Literal["open", "unknown", "closed"]

# 음식점 후보 묶음. meal: 식사 후보(동선 단계 자동 배정, 동선 화면의 식당 바꾸기),
# restaurant: 장소 페이지의 주변 식당(식당·이자카야·바 범위 전부), cafe: 장소 페이지의 주변 카페(카페·디저트 범위)
RestaurantCandidateGroup = Literal["meal", "restaurant", "cafe"]


# 음식점 후보 조회 API의 항목. 식사에 고른 식당(RestaurantOption)과 같은 형태에 식사 판정과,
# 식당 고르기 창 카드에 보여 줄 게시글·후기 수와 사진(식당 둘러보기 목록과 같은 값)을 더한다
class RestaurantCandidateItem(RestaurantOption):
    meal_fit: MealFit | None = Field(
        description="식사 시간을 주었을 때의 식사 판정. 식사 시간을 주지 않았으면 None",
    )
    post_count: int = Field(description="이 식당이 나온 게시글 수. 평가가 없는 글도 센다")
    review_count: int = Field(description="평가가 있는 게시글(후기) 수")
    sentiment_counts: dict[Sentiment, int] = Field(description="평가별 후기 수")
    photo_url: str | None = Field(description="카드에 보여 줄 작은 사진(긴 쪽 480px) 주소. 사진이 없으면 null")


# 식사 시간에 영업하는 후보가 없으면 식당 없이 식사 슬롯만 남긴다(추천 식당 없음)
class SelectedMeal(MealPlan):
    restaurant_id: str | None = Field(
        description="선택한 음식점의 DB 고유 ID. 식당이 없거나 지도에서 직접 지정한 식당이면 None",
    )
    selected: RestaurantOption | None = Field(
        description="선택한 음식점과 기준 장소와의 거리. 식당이 없으면 None",
    )
    pinned: bool = Field(
        default=False,
        description="사용자가 고른 식당이면 True. 그날을 다시 계산할 때 조건이 맞으면 유지한다",
    )
    released_pin_note: str | None = Field(
        default=None,
        description=(
            "그날을 다시 계산하며 사용자가 고른 식당을 유지하지 못했을 때의 안내(식당 이름과 이유). "
            "동선 편집에서 식당을 바꾸면 지운다"
        ),
    )


# 날짜별 계획 결과와 음식점 배정 결과
class DailyPlanResult(BaseModel):
    daily_input: DailyRouteInput
    place_details: dict[str, PlaceVisitDetails]
    restaurant_candidates: dict[str, list[RestaurantCandidate]]
    restaurant_details: dict[str, RestaurantDetails]
    optimized_route: RouteOptimizationResult
    # 고정 끼니 식당의 상세(Google Place ID별, 그날 영업 구간 포함). 장소에 식당을 넣은 날에만 있다
    fixed_restaurants: dict[str, RestaurantDetails] = Field(default_factory=dict)


class AssignedDailyPlan(BaseModel):
    daily_input: DailyRouteInput
    place_details: dict[str, PlaceVisitDetails]
    optimized_route: RouteOptimizationResult
    selected_meals: list[SelectedMeal]


# 날짜별 처리 중 오류가 나 그날 일정을 만들지 못한 기록. 나머지 날짜는 계속 진행한다
class FailedDay(BaseModel):
    day: int = Field(ge=1, description="실패한 여행 일차")
    reason: str = Field(description="화면에 보여 줄 실패 이유(오류 원문은 로그에 남긴다)")
