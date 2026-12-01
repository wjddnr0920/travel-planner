"""사용자 여행 입력 모델.

`TravelPlanningInput`은 여행 날짜·시각, 지역, 페이스, 선호와 예약 정보를 받는 외부 입력 모델이다.
"""

from datetime import date, time
from typing import Literal

from pydantic import BaseModel, Field, model_validator


class TravelPlanningInput(BaseModel):
    entry_date: date = Field(description="여행 입국일")
    entry_time: time = Field(default=time(14, 0),description="입국 시간(일본 공항에 도착하는 시간)")

    departure_date: date = Field(description="여행 출국일")
    departure_time: time = Field(default=time(14, 0), description="출국 시간(일본 공항에서 출국하는 시간)")

    prefecture: str = Field(description="여행 지역(도도부현)")
    pace: Literal["널널", "빼곡"] = Field(
        description=("사용자가 원하는 여행 페이스"
                     "'널널'은 관광지 관람 시간을 평균 시간으로, 점심/저녁 식사를 1시간 반으로"
                     "'빼곡'은 관광지 관람 시간을 최소 시간으로, 점심/저녁 식사를 1시간으로 진행하는 일정이다."))
    style: Literal["근교 위주", "도시 위주", "균형 있게"] = Field(default="균형 있게",
        description=("사용자가 선호하는 여행 구성 방식"
                     "'근교 위주'는 사용자가 여행하는 도도부현과 인접한 도도부현 위주로"
                     "'도시 위주'는 사용자가 여행하는 도도부현 위주로"
                     "'균형 있게'는 근교와 도시를 밸런스 있게 구성 한다."))

    daily_start_time: time = Field(default=time(9, 0), description="하루 일정을 시작하는 시간")
    daily_end_time: time = Field(default=time(21, 0), description="하루 일정을 종료하는 시간")

    visit_place: list[str] = Field(default_factory=list, description="사용자가 가고 싶은 관광지 목록(필수X)")
    reserved_hotel: str | None = Field(default=None, description="사용자가 예약한 호텔명")
    reserved_flight: str | None = Field(default=None, description="사용자가 예약한 항공편(어느 공항으로 입/출국하는지)")

    # 입국일이 출국일보다 늦거나, 일정 시작 시간이 종료 시간보다 빠른 비정상적 입력 검증
    @model_validator(mode="after")
    def validate_travel_period(self):
        if self.entry_date > self.departure_date:
            raise ValueError("입국일은 출국일보다 늦을 수 없습니다.")

        if self.daily_start_time >= self.daily_end_time:
            raise ValueError(
                "하루 일정 시작 시간은 종료 시간보다 빨라야 합니다."
            )

        return self
