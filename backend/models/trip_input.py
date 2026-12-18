"""사용자 여행 입력 모델.

- `Prefecture`: 여행 지역으로 고를 수 있는 도도부현
- `SelectedPlace`: 자동완성으로 고른 장소(요청 장소·예약한 숙소)
- `TripPeriod`: 입국·출국 일시와 하루 활동 시간. 입력 화면의 이동만 하는 날 안내도 이 모델로 판정한다
- `TravelPlanningInput`: 여행 기간과 지역, 페이스, 선호, 요청 장소·숙소·공항을 받는 외부 입력 모델(AI 일정)
- `TripSettings`: 여행을 만든 뒤 일정 화면에서 고치는 날짜·시각·페이스. 두 일정의 여행 입력에 같은 칸이 있다
- `ManualTripInput`: 직접 일정의 여행 입력(지역과, 정한 만큼의 날짜·시각·페이스). 숙소·공항은 일정 문서에 둔다
"""

from datetime import date, datetime, time
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from backend.models.trip_days import TripDay, build_trip_days
from backend.rules import (
    DEPARTURE_AIRPORT_ARRIVAL_HOURS,
    ENTRY_AIRPORT_EXIT_HOURS,
    MAX_PLACE_ADDRESS_LENGTH,
    MAX_PLACE_NAME_LENGTH,
    MAX_TRIP_DAYS,
    MAX_VISIT_PLACES,
    MEAL_MINUTES,
)

# 여행 페이스. '널널'은 관람 시간을 평균 시간으로·식사를 1시간 반으로, '빼곡'은 관람 시간을 최소 시간으로·식사를 1시간으로 잡는다
Pace = Literal["널널", "빼곡"]

# 여행 지역. 화면의 도도부현 목록(frontend/src/lib/prefectures.ts)과 같다
Prefecture = Literal[
    "홋카이도",
    "아오모리", "이와테", "미야기", "아키타", "야마가타", "후쿠시마",
    "이바라키", "도치기", "군마", "사이타마", "지바", "도쿄", "가나가와",
    "니가타", "도야마", "이시카와", "후쿠이", "야마나시", "나가노", "기후", "시즈오카", "아이치",
    "미에", "시가", "교토", "오사카", "효고", "나라", "와카야마",
    "돗토리", "시마네", "오카야마", "히로시마", "야마구치",
    "도쿠시마", "가가와", "에히메", "고치",
    "후쿠오카", "사가", "나가사키", "구마모토", "오이타", "미야자키", "가고시마", "오키나와",
]


class SelectedPlace(BaseModel):
    place_name: str = Field(min_length=1, max_length=MAX_PLACE_NAME_LENGTH, description="Google Maps 기준 장소명")
    place_id: str = Field(min_length=1, description="Google Maps Place ID")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    address: str = Field(min_length=1, max_length=MAX_PLACE_ADDRESS_LENGTH, description="Google Maps 기준 주소")


class TripPeriod(BaseModel):
    entry_date: date = Field(description="여행 입국일")
    entry_time: time = Field(description="입국 시간(일본 공항에 도착하는 시간)")

    departure_date: date = Field(description="여행 출국일")
    departure_time: time = Field(description="출국 시간(일본 공항에서 출국하는 시간)")

    daily_start_time: time = Field(default=time(9, 0), description="하루 일정을 시작하는 시간")
    daily_end_time: time = Field(default=time(21, 0), description="하루 일정을 종료하는 시간")

    def trip_days(self, pace: Pace = "빼곡") -> list[TripDay]:
        """날짜별 활동 가능 시간, 이동만 하는 날, 먹을 수 있는 끼니. 끼니는 페이스로 정하는 식사 시간에 따라 달라진다."""
        return build_trip_days(
            self.entry_date,
            self.entry_time,
            self.departure_date,
            self.departure_time,
            self.daily_start_time,
            self.daily_end_time,
            MEAL_MINUTES[pace],
        )

    # 출국 일시가 입국 일시보다 빠르거나, 여행 기간이 상한을 넘거나, 일정 시작 시간이 종료 시간보다 늦거나,
    # 입출국 시각 때문에 모든 날이 이동만 하는 날인 입력 검증
    @model_validator(mode="after")
    def validate_travel_period(self):
        entry_at = datetime.combine(self.entry_date, self.entry_time)
        departure_at = datetime.combine(self.departure_date, self.departure_time)

        if entry_at >= departure_at:
            raise ValueError("출국 일시는 입국 일시보다 늦어야 합니다.")

        if (self.departure_date - self.entry_date).days + 1 > MAX_TRIP_DAYS:
            raise ValueError(
                f"여행 기간은 최대 {MAX_TRIP_DAYS - 1}박 {MAX_TRIP_DAYS}일입니다."
            )

        if self.daily_start_time >= self.daily_end_time:
            raise ValueError(
                "하루 일정 시작 시간은 종료 시간보다 빨라야 합니다."
            )

        if all(day.move_only for day in self.trip_days()):
            raise ValueError(
                f"입국 {ENTRY_AIRPORT_EXIT_HOURS}시간 뒤부터 출국 {DEPARTURE_AIRPORT_ARRIVAL_HOURS}시간 전까지 "
                "활동할 수 있는 시간이 없어 일정을 만들 수 없습니다."
            )

        return self


class TravelPlanningInput(TripPeriod):
    prefecture: Prefecture = Field(description="여행 지역(도도부현)")
    pace: Pace = Field(
        description=("사용자가 원하는 여행 페이스"
                     "'널널'은 관광지 관람 시간을 평균 시간으로, 점심/저녁 식사를 1시간 반으로"
                     "'빼곡'은 관광지 관람 시간을 최소 시간으로, 점심/저녁 식사를 1시간으로 진행하는 일정이다."))
    style: Literal["근교 위주", "도시 위주", "균형 있게"] = Field(default="균형 있게",
        description=("사용자가 선호하는 여행 구성 방식"
                     "'근교 위주'는 사용자가 여행하는 도도부현과 인접한 도도부현 위주로"
                     "'도시 위주'는 사용자가 여행하는 도도부현 위주로"
                     "'균형 있게'는 근교와 도시를 밸런스 있게 구성 한다."))

    visit_places: list[SelectedPlace] = Field(default_factory=list, description="사용자가 가고 싶은 장소 목록(필수X)")
    reserved_hotel: SelectedPlace | None = Field(default=None, description="사용자가 예약한 숙소")
    entry_airport_code: str | None = Field(default=None, description="입국 공항 코드. 출국 공항 코드와 함께 지정한다")
    departure_airport_code: str | None = Field(default=None, description="출국 공항 코드. 입국 공항 코드와 함께 지정한다")

    # 장소를 너무 많이 요청하거나, 같은 장소를 여러 번 요청하거나, 입국·출국 공항 중 하나만 지정한 입력 검증
    @model_validator(mode="after")
    def validate_selections(self):
        if len(self.visit_places) > MAX_VISIT_PLACES:
            raise ValueError(f"원하는 장소는 {MAX_VISIT_PLACES}곳까지 넣을 수 있어요.")

        place_ids = [place.place_id for place in self.visit_places]
        if len(place_ids) != len(set(place_ids)):
            raise ValueError("같은 장소를 여러 번 요청할 수 없습니다.")

        if (self.entry_airport_code is None) != (self.departure_airport_code is None):
            raise ValueError("입국·출국 공항은 함께 지정하거나 둘 다 비워야 합니다.")

        return self


class TripSettings(BaseModel):
    # 날짜는 둘 다, 시각은 네 칸 모두 함께 정한다. AI 일정은 모두 정해져 있고, 직접 일정은 정하기 전까지 None이다
    entry_date: date | None = Field(default=None, description="입국일")
    departure_date: date | None = Field(default=None, description="출국일")
    entry_time: time | None = Field(default=None, description="입국 시간(일본 공항에 도착하는 시간)")
    departure_time: time | None = Field(default=None, description="출국 시간(일본 공항에서 출국하는 시간)")
    daily_start_time: time | None = Field(default=None, description="하루 일정을 시작하는 시간")
    daily_end_time: time | None = Field(default=None, description="하루 일정을 종료하는 시간")
    pace: Pace | None = Field(default=None, description="여행 페이스. AI 동선을 만들 때 정한다")

    # 날짜·시각을 일부만 정했거나, 출국일이 입국일보다 앞이거나, 여행 기간이 상한을 넘는 입력 검증
    @model_validator(mode="after")
    def validate_settings(self):
        if (self.entry_date is None) != (self.departure_date is None):
            raise ValueError("입국일과 출국일은 함께 정해야 합니다.")

        times = (self.entry_time, self.departure_time, self.daily_start_time, self.daily_end_time)
        if None in times and any(value is not None for value in times):
            raise ValueError("입출국 시각과 하루 시작·끝 시각은 함께 정해야 합니다.")

        if self.entry_date is not None:
            if self.departure_date < self.entry_date:
                raise ValueError("출국일은 입국일보다 앞일 수 없습니다.")
            if self.day_count() > MAX_TRIP_DAYS:
                raise ValueError(f"여행 기간은 최대 {MAX_TRIP_DAYS - 1}박 {MAX_TRIP_DAYS}일입니다.")

        return self

    def day_count(self) -> int | None:
        """정한 날짜의 여행 일수. 날짜를 정하지 않았으면 None."""
        if self.entry_date is None:
            return None
        return (self.departure_date - self.entry_date).days + 1

    def trip_days(self) -> list[TripDay] | None:
        """일차별 활동 가능 시간과 끼니. 날짜나 시각을 정하지 않았으면 None.

        시각이 기간과 맞지 않으면(출국 일시가 입국 일시보다 빠르거나, 모든 날이 이동만 하는 날) ValidationError다.
        """
        if self.entry_date is None or self.entry_time is None:
            return None
        period = TripPeriod(**self.model_dump(exclude={"pace"}))
        return period.trip_days(self.pace or "빼곡")


class ManualTripInput(TripSettings):
    prefecture: Prefecture = Field(description="여행 지역(도도부현)")
