"""C(시간표) 단계의 교통 조회·시간표 모델.

- `RouteVisit`: 교통 조회용 관광·식사 항목과 체류 시간
- `TransitRoute`: 교통 조회 화면에 나온 경로 하나의 시각, 이동 순서, 1인 요금, 걷는 시간, 처음 타는 곳
- `TransitResult`: 교통 조회 결과. 고른 경로와 조회한 경로 전체, 직선거리 추정 여부를 함께 담는다
- `TransitLeg`: 구간별 출발·도착 항목, 조회 결과, 일정상 도착 시각, 기다린 시간, 다음 출발 시각
- `ScheduleNotice`: 시간표 블록에 붙는 사실 안내(영업 안 함·영업 종료·공항 마감·늦은 식사·확인 필요)
- `MoveBlock`, `WaitBlock`, `VisitBlock`, `MealBlock`, `ScheduleBlock`: 시간표의 이동·여유 시간·관람·식사 블록
- `DailyRouteResult`: 교통 구간과 시간표 블록까지 포함한 하루 최종 결과. 그 시간표를 만든 동선 계획도 담는다
"""

from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, Field, model_validator

from backend.models.routes import (
    DailyRouteInput,
    PlaceVisitDetails,
    RouteOptimizationResult,
    RoutePlace,
    SelectedMeal,
)


class RouteVisit(BaseModel):
    place: RoutePlace
    activity_type: Literal["start", "visit", "meal", "end"]
    duration_minutes: int = Field(default=0, ge=0)

    # 식사 항목에만 사용
    anchor_place_id: str | None = None
    restaurant_id: str | None = None
    meal_type: Literal["lunch", "dinner"] | None = None


# 교통 조회 화면에 나온 경로 하나
class TransitRoute(BaseModel):
    departure_at: AwareDatetime
    arrival_at: AwareDatetime
    route_summary: str = Field(
        description="이동 순서(예: 난카이 특급 → 미도스지선). 전 구간 도보면 도보",
    )
    # 대중교통 경로는 선택해야 화면에 나오는 값이다. 선택하지 못했으면 모두 None으로 남는다
    fare_yen: int | None = Field(
        default=None,
        ge=0,
        description="1인 요금(엔). 화면에 요금이 없어도 None",
    )
    walk_minutes: int | None = Field(
        default=None,
        ge=0,
        description="걷는 시간 합(분)",
    )
    boarding_place: str | None = Field(
        default=None,
        description="처음 타는 역이나 정류장. 전 구간 도보여도 None",
    )
    boarding_at: AwareDatetime | None = Field(
        default=None,
        description="처음 타는 시각. 전 구간 도보여도 None",
    )


class TransitResult(BaseModel):
    success: bool = Field(
        description="이동 정보를 확인했으면 true, 실패했으면 false"
    )
    departure_at: datetime | None = Field(
        default=None,
        description="출발 시각. 날짜와 시간대 포함"
    )
    arrival_at: datetime | None = Field(
        default=None,
        description="도착 시각. 날짜와 시간대 포함"
    )
    route_summary: str = Field(
        description="경로 설명 또는 실패 이유"
    )
    fare_yen: int | None = Field(
        default=None,
        ge=0,
        description="고른 경로의 1인 요금(엔). 화면에 없거나 읽지 못했거나 추정·에이전트 조회이면 None",
    )
    routes: list[TransitRoute] = Field(
        default_factory=list,
        description=(
            "조회한 경로 전체(고른 경로 포함, 화면 순서). 이동 생략·추정·에이전트 조회이거나 "
            "전체 경로를 남기기 전에 저장한 결과이면 빈 목록"
        ),
    )

    # 직선거리 추정이면 True
    is_estimated: bool = False


class TransitLeg(BaseModel):
    origin: RouteVisit = Field(description="출발 장소와 활동 종류")
    destination: RouteVisit = Field(
        description="도착 장소와 활동 종류, 체류 시간, 식사 정보",
    )
    requested_departure_at: AwareDatetime = Field(
        description="이전 활동 종료 시각. 교통 조회의 요청 출발 시각",
    )
    transit: TransitResult = Field(
        description="교통 조회 결과. 이동 생략 시 출발·도착이 같은 결과",
    )
    move_skipped: bool = Field(description="이동을 생략했으면 True")
    scheduled_arrival_at: AwareDatetime = Field(
        description="일정상 도착 시각. 일반 조회는 10분 단위로 올림",
    )
    travel_minutes: int = Field(
        ge=0,
        description="요청 출발부터 일정상 도착까지의 시간(분)",
    )
    wait_minutes: int = Field(
        default=0,
        ge=0,
        description="일찍 도착해 활동을 시작하기까지 기다린 시간(분). 식사는 계획 시각, 관광지는 여는 시각까지 기다린다",
    )
    next_departure_at: AwareDatetime | None = Field(
        description="도착지 활동을 마친 뒤 다음 출발 시각. 최종 도착지는 None",
    )

    # 최종 도착지만 다음 출발이 없어야 관람·식사 블록의 종료 시각이 보장됨
    @model_validator(mode="after")
    def validate_next_departure(self):
        is_end = self.destination.activity_type == "end"
        if is_end != (self.next_departure_at is None):
            raise ValueError(
                "다음 출발 시각은 최종 도착지에서만 비어 있어야 합니다."
            )
        return self


# 시간표 블록에 붙는 사실 안내. 계획을 평가하지 않고 여행자가 알아야 할 사실만 담는다
class ScheduleNotice(BaseModel):
    kind: Literal[
        "closed_on_arrival",
        "closes_during",
        "late_departure",
        "airport_deadline",
        "late_meal",
        "hours_unknown",
        "estimated_move",
        "no_restaurant",
    ] = Field(
        description=(
            "시작할 때 영업 안 함, 관람·식사 중 영업 종료, 요청 시각에 탈 교통편 없음(한참 늦은 출발), "
            "출국일 공항 도착 마감 초과, 식사 시간대보다 늦은 시작, "
            "영업시간 미확인, 추정 이동 시간, 추천 식당 없음"
        ),
    )
    level: Literal["notice", "check"] = Field(
        description="notice: 실제로 어긋나는 사실, check: 정보가 불확실해 확인이 필요함",
    )
    message: str = Field(description="화면에 보여 줄 짧은 문장")
    over_minutes: int | None = Field(default=None, ge=1, description="넘거나 늦는 분 수. 해당 없으면 None")


# 시간표 블록
class MoveBlock(BaseModel):
    type: Literal["move"]
    title: str
    start_at: AwareDatetime
    end_at: AwareDatetime
    minutes: int = Field(ge=0)
    description: str = Field(description="경로 요약")
    fare_yen: int | None = Field(
        default=None,
        ge=0,
        description="1인 요금(엔). 요금을 모르거나 요금을 저장하기 전에 만든 시간표면 None",
    )
    is_estimated: bool = Field(description="직선거리 추정이면 True")
    directions_url: str = Field(
        description="Google Maps 대중교통 길찾기 URL",
    )
    notices: list[ScheduleNotice] = Field(
        default_factory=list,
        description="추정 이동 시간, 요청 시각에 탈 교통편 없음, 출국일 공항 도착 마감 초과",
    )


# 일찍 도착해 활동 시작까지 기다리는 시간
class WaitBlock(BaseModel):
    type: Literal["wait"]
    title: str
    start_at: AwareDatetime
    end_at: AwareDatetime
    minutes: int = Field(ge=0)
    description: str = Field(description="기다리는 이유(예: 점심 시각까지, 여는 시각까지)")


class VisitBlock(BaseModel):
    type: Literal["visit"]
    title: str
    start_at: AwareDatetime
    end_at: AwareDatetime
    minutes: int = Field(ge=0)
    description: str

    # 지도 표시용 장소 정보
    place_id: str
    latitude: float
    longitude: float
    address: str

    notices: list[ScheduleNotice] = Field(
        default_factory=list,
        description="영업시간 미확인, 시작할 때 영업 안 함, 관람·식사 중 영업 종료(식사는 추천 식당 없음, 늦은 시작도)",
    )


class MealBlock(VisitBlock):
    type: Literal["meal"]
    meal_type: Literal["lunch", "dinner"]
    # 추천 식당이 없으면 식사 기준 장소의 위치를 쓴다
    restaurant_id: str | None = Field(
        description="선택한 음식점의 DB 고유 ID. 식당이 없거나 지도에서 직접 지정한 식당이면 None",
    )


ScheduleBlock = Annotated[
    MoveBlock | WaitBlock | VisitBlock | MealBlock,
    Field(discriminator="type"),
]


class DailyRouteResult(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    travel_date: date = Field(description="해당 일차의 날짜")
    # 하루 입력·관람 정보·방문 순서·식당은 이 시간표를 만든 동선 계획 그대로다.
    # 지금 동선 계획과 비교해 시간표를 다시 만들 날을 찾는다
    daily_input: DailyRouteInput
    place_details: dict[str, PlaceVisitDetails]
    optimized_route: RouteOptimizationResult
    selected_meals: list[SelectedMeal]
    transit_legs: list[TransitLeg]
    daily_schedule: list[ScheduleBlock]
