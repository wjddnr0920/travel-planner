"""날짜별 활동 가능 시간, "이동만 하는 날"과 그날 넣을 끼니 판정.

입국일은 입국 1시간 뒤부터, 출국일은 출국 2시간 전까지 활동할 수 있고, 그 밖의 날은 하루 활동 시간을 쓴다.
활동 가능 시간이 없는 날은 관광·식사 없이 공항↔숙소 이동만 한다. LLM을 호출하기 전에 입력만으로 판정한다.
그날 넣을 끼니(점심·저녁)는 식사 시작 허용 시간대와 활동 시간으로 정한다(동선 단계와 실행 전 확인이 같이 쓴다).
화면은 저장하기 전의 날짜·시각으로도 바로 보여 주려고 같은 규칙을 frontend/src/lib/tripPeriod.ts에 둔다.
"""

from datetime import date, datetime, time, timedelta
from typing import Literal

from pydantic import BaseModel, Field

from backend.rules import DEPARTURE_AIRPORT_ARRIVAL_HOURS, ENTRY_AIRPORT_EXIT_HOURS, MEAL_START_WINDOWS

MealType = Literal["lunch", "dinner"]


class TripDay(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    travel_date: date = Field(description="해당 일차의 날짜")
    # 입국 1시간 뒤·출국 2시간 전은 자정을 넘어 다른 날짜가 될 수 있어 일시로 둔다
    start_at: datetime = Field(description="활동 시작 일시. 입국일은 공항을 출발하는 일시")
    end_by: datetime = Field(description="활동 종료 일시. 출국일은 공항에 도착해야 하는 일시")
    move_only: bool = Field(description="활동 가능 시간이 없어 공항↔숙소 이동만 하는 날이면 True")
    meals: list[MealType] = Field(description="그날 먹을 수 있는 끼니. 이동만 하는 날은 비어 있다")


def required_meals(
    start_at: datetime,
    end_by: datetime,
    end_is_strict: bool,
    meal_minutes: int,
) -> list[MealType]:
    """활동 시작·종료 일시로 그날 넣을 끼니를 정한다.

    점심은 시작이 점심 시작 허용 시간대의 끝 이하이면, 저녁은 활동 시간이 저녁 시작 허용 시간대와 겹치면 넣는다.
    종료가 필수 마감인 날(출국일)은 그 끼니를 가장 이른 시각에 시작해 마감 전에 끝낼 수 있을 때만 넣는다.
    """
    _, lunch_end = MEAL_START_WINDOWS["lunch"]
    dinner_start, dinner_end = MEAL_START_WINDOWS["dinner"]
    start = start_at.time()
    end = end_by.time()

    def ends_before_deadline(meal_type: MealType) -> bool:
        if not end_is_strict:
            return True
        window_start, _ = MEAL_START_WINDOWS[meal_type]
        earliest = max(start_at, datetime.combine(start_at.date(), window_start))
        return earliest + timedelta(minutes=meal_minutes) <= end_by

    meals: list[MealType] = []
    if start <= lunch_end and ends_before_deadline("lunch"):
        meals.append("lunch")
    if start <= dinner_end and end >= dinner_start and ends_before_deadline("dinner"):
        meals.append("dinner")
    return meals


def build_trip_days(
    entry_date: date,
    entry_time: time,
    departure_date: date,
    departure_time: time,
    daily_start_time: time,
    daily_end_time: time,
    meal_minutes: int,
) -> list[TripDay]:
    total_days = (departure_date - entry_date).days + 1

    airport_exit_at = (
        datetime.combine(entry_date, entry_time)
        + timedelta(hours=ENTRY_AIRPORT_EXIT_HOURS)
    )
    airport_arrival_by = (
        datetime.combine(departure_date, departure_time)
        - timedelta(hours=DEPARTURE_AIRPORT_ARRIVAL_HOURS)
    )

    trip_days: list[TripDay] = []

    for day in range(1, total_days + 1):
        travel_date = entry_date + timedelta(days=day - 1)

        # 입국일의 공항 출발과 출국일의 공항 도착 마감은 하루 활동 시간보다 우선한다
        start_at = (
            airport_exit_at
            if day == 1
            else datetime.combine(travel_date, daily_start_time)
        )
        end_by = (
            airport_arrival_by
            if day == total_days
            else datetime.combine(travel_date, daily_end_time)
        )

        move_only = start_at >= end_by

        trip_days.append(
            TripDay(
                day=day,
                travel_date=travel_date,
                start_at=start_at,
                end_by=end_by,
                move_only=move_only,
                meals=[] if move_only else required_meals(start_at, end_by, day == total_days, meal_minutes),
            )
        )

    return trip_days
