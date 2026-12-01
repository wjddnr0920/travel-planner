"""여행 API: 생성(백그라운드 실행 시작), 문서·실행 상태 조회, 입력 화면의 일차 판정."""

from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from backend.models.trip_days import TripDay
from backend.models.trip_document import TripDocument, TripRun
from backend.models.trip_input import TravelPlanningInput, TripPeriod

router = APIRouter(tags=["trips"])


class TripWithRun(BaseModel):
    trip: TripDocument
    run: TripRun | None = Field(description="생성 응답은 첫 실행, 조회 응답은 가장 최근 실행")


@router.post("/trips", status_code=201)
def create_trip(trip_input: TravelPlanningInput, request: Request) -> TripWithRun:
    """입력을 검증하고 문서와 첫 실행을 만든 뒤 백그라운드 실행을 시작한다. 실행 결과는 기다리지 않는다."""
    state = request.app.state

    # 사용자가 고른 공항 코드가 DB 공항 목록에 있는지 확인
    if trip_input.entry_airport_code is not None:
        known_codes = {
            airport.airport_code
            for airport in state.services.airports.list_candidates()
        }
        unknown_codes = sorted(
            {trip_input.entry_airport_code, trip_input.departure_airport_code} - known_codes
        )
        if unknown_codes:
            raise HTTPException(
                status_code=422,
                detail=f"공항 목록에 없는 공항 코드입니다: {', '.join(unknown_codes)}",
            )

    trip, run = state.trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"))
    state.runner.submit(trip.id, run.id, trip_input)

    return TripWithRun(trip=trip, run=run)


@router.get("/trips/{trip_id}")
def get_trip(trip_id: UUID, request: Request) -> TripWithRun:
    """새로고침 때 링크의 여행 ID로 문서와 최근 실행을 복원한다."""
    trips = request.app.state.trips

    trip = trips.get_trip(trip_id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    return TripWithRun(trip=trip, run=trips.get_latest_run(trip_id))


@router.get("/trips/{trip_id}/runs/{run_id}")
def get_run(trip_id: UUID, run_id: UUID, request: Request) -> TripRun:
    """화면이 진행 상태를 주기적으로 조회한다. 다른 여행의 실행은 찾지 않는다."""
    run = request.app.state.trips.get_run(trip_id, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="실행 기록을 찾을 수 없습니다.")

    return run


@router.post("/trip-days")
def check_trip_days(period: TripPeriod) -> list[TripDay]:
    """입력 화면이 생성 전에 일차별 활동 가능 시간과 이동만 하는 날을 안내하는 데 쓴다."""
    return period.trip_days()
