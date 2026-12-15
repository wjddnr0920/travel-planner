"""여행 입력과 교통 구간 모델의 검증."""

from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import pytest
from pydantic import ValidationError

from backend.models.schedule import RouteVisit, TransitLeg, TransitResult, TransitRoute
from backend.models.trip_input import SelectedPlace, TravelPlanningInput
from tests.fakes import PLACES, route_place

TOKYO = ZoneInfo("Asia/Tokyo")


def make_input(**fields) -> TravelPlanningInput:
    values = {
        "entry_date": date(2027, 1, 15),
        "entry_time": time(10, 0),
        "departure_date": date(2027, 1, 17),
        "departure_time": time(22, 0),
        "prefecture": "오사카",
        "pace": "널널",
    }
    values.update(fields)
    return TravelPlanningInput(**values)


def test_input_defaults():
    trip = make_input()

    assert trip.style == "균형 있게"
    assert (trip.daily_start_time, trip.daily_end_time) == (time(9, 0), time(21, 0))
    assert trip.visit_places == []
    assert trip.reserved_hotel is None
    assert (trip.entry_airport_code, trip.departure_airport_code) == (None, None)


@pytest.mark.parametrize(
    "fields",
    [
        {"entry_date": date(2027, 1, 18)},
        # 같은 날 출국 시각이 입국 시각보다 빠름
        {"departure_date": date(2027, 1, 15), "departure_time": time(9, 0)},
    ],
)
def test_input_rejects_departure_not_after_entry(fields):
    with pytest.raises(ValidationError, match="출국 일시는 입국 일시보다 늦어야 합니다"):
        make_input(**fields)


def test_input_limits_trip_length():
    # 1월 15일 입국이면 22일 출국(7박 8일)까지 허용
    assert len(make_input(departure_date=date(2027, 1, 22)).trip_days()) == 8

    with pytest.raises(ValidationError, match="여행 기간은 최대 7박 8일입니다"):
        make_input(departure_date=date(2027, 1, 23))


def test_input_rejects_start_not_before_end():
    with pytest.raises(ValidationError, match="하루 일정 시작 시간은 종료 시간보다 빨라야 합니다"):
        make_input(daily_start_time=time(21, 0), daily_end_time=time(21, 0))


def test_input_rejects_when_every_day_is_move_only():
    # 1박 2일, 21:00 입국(22:00 공항 출발)·10:00 출국(08:00 공항 도착 마감)
    with pytest.raises(ValidationError, match="활동할 수 있는 시간이 없어 일정을 만들 수 없습니다"):
        make_input(
            entry_time=time(21, 0),
            departure_date=date(2027, 1, 16),
            departure_time=time(10, 0),
        )


def test_input_rejects_duplicate_places():
    place = SelectedPlace(**PLACES["오사카성"])

    with pytest.raises(ValidationError, match="같은 장소를 여러 번 요청할 수 없습니다"):
        make_input(visit_places=[place, place])


def test_input_requires_both_airports_or_neither():
    trip = make_input(entry_airport_code="KIX", departure_airport_code="ITM")
    assert (trip.entry_airport_code, trip.departure_airport_code) == ("KIX", "ITM")

    with pytest.raises(ValidationError, match="입국·출국 공항은 함께 지정하거나 둘 다 비워야 합니다"):
        make_input(entry_airport_code="KIX")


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


def test_transit_result_keeps_every_route_and_reads_results_saved_before_it():
    departure, arrival = datetime(2027, 1, 15, 10, 5, tzinfo=TOKYO), datetime(2027, 1, 15, 10, 25, tzinfo=TOKYO)
    result = TransitResult(
        success=True, departure_at=departure, arrival_at=arrival, route_summary="미도스지선", fare_yen=240,
        routes=[
            TransitRoute(
                departure_at=departure, arrival_at=arrival, route_summary="미도스지선",
                fare_yen=240, walk_minutes=5, boarding_place="난바", boarding_at=departure,
            ),
            TransitRoute(departure_at=departure, arrival_at=arrival, route_summary="도보", walk_minutes=20),
        ],
    )

    # 여행 문서와 교통 구간 캐시는 JSON으로 저장했다가 읽는다
    assert TransitResult.model_validate_json(result.model_dump_json()) == result
    # 전체 경로를 남기기 전에 저장한 결과에는 routes가 없다
    assert TransitResult.model_validate(result.model_dump(mode="json", exclude={"routes"})).routes == []


def test_next_departure_is_empty_only_at_final_destination():
    later = datetime(2027, 1, 15, 11, 0, tzinfo=TOKYO)

    assert make_leg("visit", later).next_departure_at == later
    assert make_leg("end", None).next_departure_at is None

    with pytest.raises(ValidationError, match="다음 출발 시각은 최종 도착지에서만 비어 있어야 합니다"):
        make_leg("visit", None)
    with pytest.raises(ValidationError, match="다음 출발 시각은 최종 도착지에서만 비어 있어야 합니다"):
        make_leg("end", later)
