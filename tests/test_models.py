"""여행 입력과 교통 구간 모델의 검증."""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from backend.models.schedule import RouteVisit, TransitLeg, TransitResult
from backend.models.trip_input import TravelPlanningInput
from tests.fakes import route_place

TOKYO = ZoneInfo("Asia/Tokyo")


def make_input(**fields) -> TravelPlanningInput:
    values = {
        "entry_date": date(2027, 1, 15),
        "departure_date": date(2027, 1, 17),
        "prefecture": "오사카",
        "pace": "널널",
    }
    values.update(fields)
    return TravelPlanningInput(**values)


def test_input_defaults():
    trip = make_input()

    assert trip.entry_time == time(14, 0)
    assert trip.departure_time == time(14, 0)
    assert trip.style == "균형 있게"
    assert (trip.daily_start_time, trip.daily_end_time) == (time(9, 0), time(21, 0))
    assert trip.visit_place == []


def test_input_rejects_entry_after_departure():
    with pytest.raises(ValidationError, match="입국일은 출국일보다 늦을 수 없습니다"):
        make_input(entry_date=date(2027, 1, 18))


def test_input_rejects_start_not_before_end():
    with pytest.raises(ValidationError, match="하루 일정 시작 시간은 종료 시간보다 빨라야 합니다"):
        make_input(daily_start_time=time(21, 0), daily_end_time=time(21, 0))


def make_leg(destination_type: str, next_departure_at: datetime | None) -> TransitLeg:
    departure = datetime(2027, 1, 15, 10, 0, tzinfo=TOKYO)
    arrival = departure + timedelta(minutes=20)
    return TransitLeg(
        origin=RouteVisit(place=route_place("a"), activity_type="start"),
        destination=RouteVisit(place=route_place("b"), activity_type=destination_type),
        requested_departure_at=departure,
        transit=TransitResult(
            success=True, departure_at=departure, arrival_at=arrival, route_summary="노선",
        ),
        move_skipped=False,
        scheduled_arrival_at=arrival,
        travel_minutes=20,
        next_departure_at=next_departure_at,
    )


def test_next_departure_is_empty_only_at_final_destination():
    later = datetime(2027, 1, 15, 11, 0, tzinfo=TOKYO)

    assert make_leg("visit", later).next_departure_at == later
    assert make_leg("end", None).next_departure_at is None

    with pytest.raises(ValidationError, match="다음 출발 시각은 최종 도착지에서만 비어 있어야 합니다"):
        make_leg("visit", None)
    with pytest.raises(ValidationError, match="다음 출발 시각은 최종 도착지에서만 비어 있어야 합니다"):
        make_leg("end", later)
