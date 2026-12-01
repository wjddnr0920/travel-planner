"""날짜별 활동 가능 시간과 "이동만 하는 날" 판정.

입국일은 입국 1시간 뒤부터, 출국일은 출국 2시간 전까지 활동할 수 있고, 그 밖의 날은 하루 활동 시간을 쓴다.
활동 가능 시간이 없는 날은 관광·식사 없이 공항↔숙소 이동만 한다. LLM을 호출하기 전에 입력만으로 판정한다.
"""

from datetime import date, datetime, time, timedelta

from pydantic import BaseModel, Field

from backend.rules import DEPARTURE_AIRPORT_ARRIVAL_HOURS, ENTRY_AIRPORT_EXIT_HOURS


class TripDay(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    travel_date: date = Field(description="해당 일차의 날짜")
    # 입국 1시간 뒤·출국 2시간 전은 자정을 넘어 다른 날짜가 될 수 있어 일시로 둔다
    start_at: datetime = Field(description="활동 시작 일시. 입국일은 공항을 출발하는 일시")
    end_by: datetime = Field(description="활동 종료 일시. 출국일은 공항에 도착해야 하는 일시")
    move_only: bool = Field(description="활동 가능 시간이 없어 공항↔숙소 이동만 하는 날이면 True")


def build_trip_days(
    entry_date: date,
    entry_time: time,
    departure_date: date,
    departure_time: time,
    daily_start_time: time,
    daily_end_time: time,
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

        trip_days.append(
            TripDay(
                day=day,
                travel_date=travel_date,
                start_at=start_at,
                end_by=end_by,
                move_only=start_at >= end_by,
            )
        )

    return trip_days
