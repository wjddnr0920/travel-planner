"""C(시간표) 단계의 교통 조회·시간표 모델.

- `RouteVisit`: 교통 조회용 관광·식사 항목과 체류 시간
- `ScheduleDayInput`: 시간표 하나를 만들 하루 입력. 출발지부터 도착지까지 일정의 순서 그대로다
- `ScheduleSource`: 시간표를 만든 그날 일정. 지금 일정과 비교해 시간표를 다시 만들 날을 찾는다
- `TransitRoute`: 교통 조회 화면에 나온 경로 하나의 시각, 이동 순서, 1인 요금, 걷는 시간, 처음 타는 곳
- `TransitResult`: 교통 조회 결과. 고른 경로와 조회한 경로 전체, 직선거리 추정 여부를 함께 담는다
- `TransitLeg`: 구간별 출발·도착 항목, 조회 결과, 일정상 도착 시각, 기다린 시간, 다음 출발 시각
- `ScheduleNotice`: 시간표 블록에 붙는 사실 안내(영업 안 함·영업 종료·공항 마감·늦은 식사·확인 필요)
- `MoveBlock`, `WaitBlock`, `VisitBlock`, `MealBlock`, `ScheduleBlock`: 시간표의 이동·여유 시간·관람·식사 블록
- `DailyRouteResult`: 교통 구간과 시간표 블록까지 포함한 하루 최종 결과
"""

from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, Field, model_validator

from backend.models.routes import RoutePlace
from backend.models.trip_days import MealType


class RouteVisit(BaseModel):
    place: RoutePlace
    activity_type: Literal["start", "visit", "meal", "end"]
    duration_minutes: int = Field(default=0, ge=0)

    # 먹고 마시는 곳에만 쓴다. 들르는 카페·바는 관광지처럼 visit이다
    food_kind: Literal["cafe", "bar"] | None = Field(default=None, description="들르는 카페·바이면 종류")
    category: str | None = Field(default=None, description="식당·카페·바의 음식 종류. 지도·검색으로 고른 곳은 None")
    restaurant_id: str | None = Field(default=None, description="식당·카페·바의 DB 고유 ID. 지도·검색으로 고른 곳은 None")

    # 식사에만 쓴다
    meal_type: MealType | None = None
    anchor_place_id: str | None = Field(
        default=None,
        description="식사 앞뒤 장소 중 식당에서 가까운 곳. 이 장소와 식당 사이가 가까우면 이동을 생략한다",
    )

    # 시간표를 계산할 때만 쓰고 저장하지 않는다
    opening_intervals: list[tuple[int, int]] | None = Field(
        default=None,
        exclude=True,
        description="여행 날짜 0시 기준 분 단위 영업 구간(자정을 넘기면 끝이 1,440보다 큼). 영업시간을 모르면 None",
    )


class ScheduleDayInput(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    travel_date: date = Field(description="해당 일차의 날짜")
    # 이동만 하는 날은 공항 출발·도착 마감이 자정을 넘어 다른 날짜가 될 수 있어 일시로 둔다
    start_at: datetime = Field(description="일정 시작 일시(현지 시각). 입국일은 공항을 출발하는 일시")
    end_by: datetime = Field(description="일정 종료 일시(현지 시각). 출국일은 공항에 도착해야 하는 일시")
    end_time_is_strict: bool = Field(description="종료 시각이 필수 마감이면(출국일) True")
    move_only: bool = Field(description="활동 가능 시간이 없어 공항↔숙소 이동만 하는 날이면 True")
    visits: list[RouteVisit] = Field(min_length=2, description="출발지, 들를 곳과 식사, 도착지(일정의 순서)")


# 시간표를 만든 일정의 칸 하나. 식당 없는 식사는 place_id가 None이다
class ScheduleSourceStop(BaseModel):
    place_id: str | None
    meal_type: MealType | None
    minutes: int


class ScheduleSource(BaseModel):
    travel_date: date
    start_at: datetime
    end_by: datetime
    start_place_id: str
    end_place_id: str
    stops: list[ScheduleSourceStop]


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
            "조회한 경로 전체(고른 경로 포함, 화면 순서). 이동 생략·대중교통 경로 없음·추정·에이전트 조회이거나 "
            "전체 경로를 남기기 전에 저장한 결과이면 빈 목록"
        ),
    )

    # 직선거리 추정이면 True
    is_estimated: bool = False

    # 대중교통 경로가 없는 구간이면 True. 도착 시각은 택시 기준이고, 택시 시간도 모르면 직선거리 추정이다
    no_transit: bool = False

    # 여행 날짜의 시간표가 아직 없어 요일이 같은 가장 가까운 날짜의 시간표를 썼으면 True
    uses_current_timetable: bool = False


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
        "early_meal",
        "late_meal",
        "no_transit",
        "estimated_move",
        "no_restaurant",
    ] = Field(
        description=(
            "시작할 때 영업 안 함, 관람·식사 중 영업 종료, 요청 시각에 탈 교통편 없음(한참 늦은 출발), "
            "출국일 공항 도착 마감 초과, 식사 시간대보다 이른 시작·늦은 시작, 대중교통 경로가 없는 구간, "
            "추정 이동 시간, 추천 식당 없음"
        ),
    )
    level: Literal["notice", "check"] = Field(
        description="notice: 실제로 어긋나는 사실, check: 정보가 불확실해 확인이 필요함",
    )
    message: str = Field(description="화면에 보여 줄 짧은 문장")
    over_minutes: int | None = Field(default=None, ge=1, description="넘거나 이르거나 늦은 분 수. 해당 없으면 None")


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
    no_transit: bool = Field(description="대중교통 경로가 없는 구간이면 True. 추정이 아니면 택시 기준 시간이다")
    uses_current_timetable: bool = Field(
        description="여행 날짜의 시간표가 아직 없어 요일이 같은 가장 가까운 날짜의 시간표를 썼으면 True",
    )
    directions_url: str = Field(
        description="Google Maps 길찾기 URL. 대중교통 경로가 없는 구간이면 자동차 경로로 연다",
    )
    notices: list[ScheduleNotice] = Field(
        default_factory=list,
        description="대중교통 경로가 없는 구간, 추정 이동 시간, 요청 시각에 탈 교통편 없음, 출국일 공항 도착 마감 초과",
    )


# 일찍 도착해 활동 시작까지 기다리는 시간
class WaitBlock(BaseModel):
    type: Literal["wait"]
    title: str
    start_at: AwareDatetime
    end_at: AwareDatetime
    minutes: int = Field(ge=0)
    description: str = Field(description="기다리는 이유(예: 점심 시각까지, 여는 시각까지)")


# 관람·식사 블록이 함께 쓰는 칸
class StayBlock(BaseModel):
    title: str
    start_at: AwareDatetime
    end_at: AwareDatetime
    minutes: int = Field(ge=0)

    # 지도 표시용 장소 정보
    place_id: str
    latitude: float
    longitude: float
    address: str

    notices: list[ScheduleNotice] = Field(
        default_factory=list,
        description="시작할 때 영업 안 함, 관람·식사 중 영업 종료(식사는 추천 식당 없음, 이르거나 늦은 시작도)",
    )


class VisitBlock(StayBlock):
    type: Literal["visit"]


class MealBlock(StayBlock):
    type: Literal["meal"]
    meal_type: MealType


ScheduleBlock = Annotated[
    MoveBlock | WaitBlock | VisitBlock | MealBlock,
    Field(discriminator="type"),
]


class DailyRouteResult(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    travel_date: date = Field(description="해당 일차의 날짜")
    source: ScheduleSource = Field(description="이 시간표를 만든 그날 일정")
    transit_legs: list[TransitLeg]
    daily_schedule: list[ScheduleBlock]
