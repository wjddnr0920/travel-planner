"""여행 API: 생성, 문서·실행 상태 조회, 편집 저장, 단계 확정, 다시 시도, 입력 화면의 일차 판정.

편집 저장·확정·다시 시도는 대기·실행 중인 실행이 없고 화면이 가진 revision이 문서와 같을 때만 받는다(409).
확인한 뒤 쓰기 전에 다른 요청이 끼어들어도 저장소가 쓰는 순간에 revision과 실행 중 여부를 다시 확인한다.
"""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, computed_field

from backend.graphs.pipeline import STAGE_OUTPUT_ADAPTERS
from backend.graphs.state import RouteStageOutput
from backend.models.places import PlacesDocument
from backend.models.trip_days import TripDay
from backend.models.trip_document import (
    RunStage,
    TripDocument,
    TripRun,
    TripStage,
    TripStatus,
    trip_status,
)
from backend.models.trip_input import TravelPlanningInput, TripPeriod

router = APIRouter(tags=["trips"])

# 문서 단계 순서. 앞 단계를 고치면 문서 단계가 그 단계로 돌아간다
STAGE_ORDER: list[TripStage] = ["input", "places", "routes", "schedule"]
# 확정한 단계 다음에 실행하는 단계
NEXT_STAGE: dict[str, RunStage] = {"places": "routes", "routes": "schedule"}

ACTIVE_RUN_ERROR = "실행 중인 작업이 끝난 뒤에 다시 시도해 주세요."
STALE_REVISION_ERROR = "다른 곳에서 여행이 바뀌었습니다. 새로고침한 뒤 다시 시도해 주세요."
# 확인한 뒤 쓰기 전에 다른 요청이 문서를 바꾸거나 실행을 시작한 경우
OVERLAPPED_REQUEST_ERROR = "다른 요청과 겹쳐 처리하지 못했습니다. 새로고침한 뒤 다시 시도해 주세요."


class TripWithRun(BaseModel):
    trip: TripDocument
    run: TripRun = Field(description="생성·확정·다시 시도 응답은 새 실행, 그 밖의 응답은 가장 최근 실행")

    @computed_field(description="화면 상태: 실행 중(running)·확인 대기(review)·실패(failed)·완료(done)")
    @property
    def status(self) -> TripStatus:
        return trip_status(self.trip, self.run)

    @computed_field(description="일차별 날짜·활동 가능 시간과 이동만 하는 날. 여행 입력으로 계산한다")
    @property
    def trip_days(self) -> list[TripDay]:
        return TravelPlanningInput.model_validate(self.trip.input).trip_days()


class RevisionRequest(BaseModel):
    revision: int = Field(description="화면이 가진 문서 revision. 문서와 다르면 409")


class PlaceEdit(RevisionRequest):
    stage: Literal["places"]
    result: PlacesDocument = Field(description="고친 장소 문서 전체")


class RouteEdit(RevisionRequest):
    stage: Literal["routes"]
    result: RouteStageOutput = Field(description="고친 B(동선 계획) 결과 전체")


# 편집 저장 요청. 고친 단계에 따라 결과 형식이 다르다
TripEdit = Annotated[PlaceEdit | RouteEdit, Field(discriminator="stage")]


class StageConfirm(RevisionRequest):
    days: list[int] | None = Field(
        default=None,
        min_length=1,
        description="다음 단계에서 다시 계산할 일차. 비우면 모든 일차",
    )


def load_trip_for_change(request: Request, trip_id: UUID, revision: int) -> tuple[TripDocument, TripRun]:
    """편집 저장·확정·다시 시도 전에 문서와 최근 실행을 읽는다.

    없는 여행이면 404, 대기·실행 중인 실행이 있거나 화면의 revision이 문서와 다르면 409.
    """
    trips = request.app.state.trips

    trip = trips.get_trip(trip_id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    run = trips.get_latest_run(trip_id)
    if run.status in ("queued", "running"):
        raise HTTPException(status_code=409, detail=ACTIVE_RUN_ERROR)

    if trip.revision != revision:
        raise HTTPException(status_code=409, detail=STALE_REVISION_ERROR)

    return trip, run


def resolve_confirm_days(trip: TripDocument, stage: RunStage, days: list[int] | None) -> list[int] | None:
    """확정할 때 고른 일차를 확인하고 중복 없이 정렬한다. 고르지 않으면 모든 일차(None)다."""
    if days is None:
        return None

    # 처음 실행하는 단계에서 일부 날짜만 계산하면 나머지 날의 결과가 비어 버린다
    if getattr(trip, stage) is None:
        raise HTTPException(status_code=422, detail="처음 실행하는 단계는 날짜를 고를 수 없습니다.")

    trip_days = {trip_day.day for trip_day in TravelPlanningInput.model_validate(trip.input).trip_days()}
    unknown_days = sorted(set(days) - trip_days)
    if unknown_days:
        raise HTTPException(
            status_code=422,
            detail=f"여행 일차가 아닌 날짜가 있습니다: {', '.join(map(str, unknown_days))}",
        )

    return sorted(set(days))


def submit_run(request: Request, trip: TripDocument, stage: RunStage, days: list[int] | None) -> TripWithRun:
    """화면이 본 문서 revision으로 실행을 만들고 백그라운드 실행을 시작한다. 실행 결과는 기다리지 않는다."""
    state = request.app.state

    run = state.trips.create_run(trip.id, stage, days, trip.revision)
    if run is None:
        raise HTTPException(status_code=409, detail=OVERLAPPED_REQUEST_ERROR)

    state.runner.submit(run)
    return TripWithRun(trip=trip, run=run)


@router.post("/trips", status_code=201)
def create_trip(trip_input: TravelPlanningInput, request: Request) -> TripWithRun:
    """입력을 검증하고 문서와 첫 실행(A 장소 계획)을 만든 뒤 백그라운드 실행을 시작한다. 실행 결과는 기다리지 않는다."""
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
    state.runner.submit(run)

    return TripWithRun(trip=trip, run=run)


@router.get("/trips/{trip_id}")
def get_trip(trip_id: UUID, request: Request) -> TripWithRun:
    """새로고침 때 링크의 여행 ID로 문서와 최근 실행, 화면 상태를 복원한다."""
    trips = request.app.state.trips

    trip = trips.get_trip(trip_id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    return TripWithRun(trip=trip, run=trips.get_latest_run(trip_id))


@router.patch("/trips/{trip_id}")
def edit_trip(trip_id: UUID, edit: TripEdit, request: Request) -> TripWithRun:
    """고친 단계 결과를 저장한다. 지금 단계나 그 앞 단계만 고칠 수 있다.

    고치면 문서 단계가 그 단계로 돌아가고 뒤 단계 결과는 남는다. 다시 계산하려면 고친 단계를 확정한다.
    """
    trip, run = load_trip_for_change(request, trip_id, edit.revision)

    if STAGE_ORDER.index(edit.stage) > STAGE_ORDER.index(trip.stage):
        raise HTTPException(status_code=409, detail="아직 확인할 차례가 아닌 단계는 수정할 수 없습니다.")

    saved = request.app.state.trips.save_edit(
        trip_id,
        edit.stage,
        STAGE_OUTPUT_ADAPTERS[edit.stage].dump_python(edit.result, mode="json"),
        edit.revision,
    )
    if saved is None:
        raise HTTPException(status_code=409, detail=OVERLAPPED_REQUEST_ERROR)

    return TripWithRun(trip=saved, run=run)


@router.post("/trips/{trip_id}/stages/{stage}/confirm", status_code=202)
def confirm_stage(
    trip_id: UUID,
    stage: Literal["places", "routes"],
    confirm: StageConfirm,
    request: Request,
) -> TripWithRun:
    """확정한 단계로 다음 단계(places → B 동선 계획, routes → C 시간표)를 실행한다.

    날짜를 고르면 그 일차만 다시 계산한다. 실패한 날 다시 만들기도 날짜를 넣어 부르므로
    (동선이 실패한 날은 places, 시간표가 실패한 날은 routes 확정) 문서 단계가 더 뒤에 있어도 받는다.
    """
    trip, _ = load_trip_for_change(request, trip_id, confirm.revision)
    next_stage = NEXT_STAGE[stage]

    # 장소를 고쳐 문서 단계가 places로 돌아갔는데 동선을 확정하는 경우 등
    if STAGE_ORDER.index(trip.stage) < STAGE_ORDER.index(stage):
        raise HTTPException(status_code=409, detail="아직 확정할 수 없는 단계입니다.")

    days = resolve_confirm_days(trip, next_stage, confirm.days)

    # 시간표는 동선 계획이 있는 날만 만들 수 있다
    if stage == "routes" and not any(
        days is None or plan["daily_input"]["day"] in days
        for plan in trip.routes["assigned_daily_plans"]
    ):
        raise HTTPException(status_code=422, detail="고른 날짜에 확정할 동선이 없습니다.")

    return submit_run(request, trip, next_stage, days)


@router.get("/trips/{trip_id}/runs/{run_id}")
def get_run(trip_id: UUID, run_id: UUID, request: Request) -> TripRun:
    """화면이 진행 상태를 주기적으로 조회한다. 다른 여행의 실행은 찾지 않는다."""
    run = request.app.state.trips.get_run(trip_id, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="실행 기록을 찾을 수 없습니다.")

    return run


@router.post("/trips/{trip_id}/runs/{run_id}/retry", status_code=202)
def retry_run(trip_id: UUID, run_id: UUID, retry: RevisionRequest, request: Request) -> TripWithRun:
    """실패한 실행을 같은 단계·일차로 다시 실행한다. 화면 상태가 실패일 때 가장 최근 실행만 받는다."""
    trip, latest = load_trip_for_change(request, trip_id, retry.revision)

    if request.app.state.trips.get_run(trip_id, run_id) is None:
        raise HTTPException(status_code=404, detail="실행 기록을 찾을 수 없습니다.")

    if latest.id != run_id or trip_status(trip, latest) != "failed":
        raise HTTPException(status_code=409, detail="다시 시도할 수 있는 실행이 아닙니다.")

    return submit_run(request, trip, latest.stage, latest.days)


@router.post("/trip-days")
def check_trip_days(period: TripPeriod) -> list[TripDay]:
    """입력 화면이 생성 전에 일차별 활동 가능 시간과 이동만 하는 날을 안내하는 데 쓴다."""
    return period.trip_days()
