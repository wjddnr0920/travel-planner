"""여행 API: 생성(AI 계획·직접 일정), 문서·실행 상태 조회, 편집 저장, 단계 확정, 다시 시도, 입력 화면의 일차 판정.

편집 저장·확정·다시 시도는 대기·실행 중인 실행이 없고 화면이 가진 revision이 문서와 같을 때만 받는다(409).
확인한 뒤 쓰기 전에 다른 요청이 끼어들어도 저장소가 쓰는 순간에 revision과 실행 중 여부를 다시 확인한다.
실행을 읽을 때 작업 스레드가 오류로 끝나 대기·실행 중으로 남은 실행은 실패로 바꿔 보여 준다.
직접 일정은 실행 기록 없이 장소 단계로 시작하고, 아직 동선·시간표를 만들지 않는다.
"""

from collections import Counter
from datetime import date
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, ValidationError, computed_field

from backend.api.route_edit import DayRouteEdit, apply_route_edit
from backend.graphs.pipeline import STAGE_OUTPUT_ADAPTERS, find_changed_days
from backend.models.places import DayPlaces, PlacesDocument
from backend.models.trip_days import TripDay
from backend.models.trip_document import (
    RunStage,
    TripDocument,
    TripRun,
    TripStage,
    TripStatus,
    trip_status,
)
from backend.models.trip_input import ManualTripInput, TravelPlanningInput, TripPeriod
from backend.rules import MAX_TRIP_DAYS

router = APIRouter(tags=["trips"])

# 문서 단계 순서. 앞 단계를 고치면 문서 단계가 그 단계로 돌아간다
STAGE_ORDER: list[TripStage] = ["input", "places", "routes", "schedule"]
# 확정한 단계 다음에 실행하는 단계
NEXT_STAGE: dict[str, Literal["routes", "schedule"]] = {"places": "routes", "routes": "schedule"}

ACTIVE_RUN_ERROR = "실행 중인 작업이 끝난 뒤에 다시 시도해 주세요."
STALE_REVISION_ERROR = "다른 곳에서 여행이 바뀌었습니다. 새로고침한 뒤 다시 시도해 주세요."
# 확인한 뒤 쓰기 전에 다른 요청이 문서를 바꾸거나 실행을 시작한 경우
OVERLAPPED_REQUEST_ERROR = "다른 요청과 겹쳐 처리하지 못했습니다. 새로고침한 뒤 다시 시도해 주세요."


class TripWithRun(BaseModel):
    trip: TripDocument
    run: TripRun | None = Field(
        description=(
            "생성·확정·다시 시도 응답은 새 실행, 그 밖의 응답은 가장 최근 실행. "
            "실행 기록이 없는 직접 일정은 None"
        ),
    )

    @computed_field(description="화면 상태: 실행 중(running)·확인 대기(review)·실패(failed)·완료(done)")
    @property
    def status(self) -> TripStatus:
        return trip_status(self.trip, self.run)

    @computed_field(
        description=(
            "AI 계획의 일차별 날짜·활동 가능 시간과 이동만 하는 날(여행 입력의 기간으로 계산). "
            "입출국 시각이 없는 직접 일정은 None"
        ),
    )
    @property
    def trip_days(self) -> list[TripDay] | None:
        if self.trip.mode == "manual":
            return None
        return TripPeriod.model_validate(self.trip.input).trip_days()

    @computed_field(
        description=(
            "확정을 기다리는 단계(places·routes)에서 다음 단계 결과가 있으면, 확정할 때 다음 단계를 다시 만들 바뀐 날"
            "(동선은 장소가 바뀌었거나 실패한 날, 시간표는 지금 동선을 반영하지 않거나 실패한 날). "
            "날짜를 골라 확정하면 고른 날에 더해진다. 그 밖에는 None"
        ),
    )
    @property
    def changed_days(self) -> list[int] | None:
        next_stage = NEXT_STAGE.get(self.trip.stage)
        if next_stage is None or getattr(self.trip, next_stage) is None:
            return None
        return find_changed_days(self.trip, next_stage)


class RevisionRequest(BaseModel):
    revision: int = Field(description="화면이 가진 문서 revision. 문서와 다르면 409")


class TripDates(BaseModel):
    entry_date: date = Field(description="입국일")
    departure_date: date = Field(description="출국일")


class PlaceEdit(RevisionRequest):
    stage: Literal["places"]
    result: PlacesDocument = Field(description="고친 장소 문서 전체")
    trip_dates: TripDates | None = Field(
        default=None,
        description=(
            "직접 일정에서 정하거나 바꾼 여행 날짜(날짜가 있는 일정에서 일차를 더하거나 빼 출국일이 바뀐 경우 포함). "
            "장소 문서와 함께 저장한다. AI 계획은 보낼 수 없다"
        ),
    )


class RouteEdit(RevisionRequest):
    stage: Literal["routes"]
    days: list[DayRouteEdit] = Field(
        description="동선 계획이 있는 모든 날의 방문 순서와 식사(일차순). 나머지는 저장된 동선 결과에서 가져온다",
    )


# 편집 저장 요청. 고친 단계에 따라 결과 형식이 다르다
TripEdit = Annotated[PlaceEdit | RouteEdit, Field(discriminator="stage")]


class StageConfirm(RevisionRequest):
    days: list[int] | None = Field(
        default=None,
        min_length=1,
        description=(
            "다음 단계에서 다시 계산할 일차. 다음 단계 결과가 있으면 앞 단계 결과가 바뀐 날(changed_days)을 더해 계산한다. "
            "비우면 다음 단계 결과가 없을 때는 모든 일차, 있을 때는 바뀐 날만"
        ),
    )


def load_trip_for_change(request: Request, trip_id: UUID, revision: int) -> tuple[TripDocument, TripRun | None]:
    """편집 저장·확정·다시 시도 전에 문서와 최근 실행(직접 일정은 없을 수 있다)을 읽는다.

    없는 여행이면 404, 대기·실행 중인 실행이 있거나 화면의 revision이 문서와 다르면 409.
    작업 스레드가 오류로 끝나 대기·실행 중으로 남은 실행은 실패로 바꾼 뒤 본다.
    """
    trips = request.app.state.trips

    trip = trips.get_trip(trip_id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    run = request.app.state.runner.fail_if_orphaned(trips.get_latest_run(trip_id))
    if run is not None and run.status in ("queued", "running"):
        raise HTTPException(status_code=409, detail=ACTIVE_RUN_ERROR)

    if trip.revision != revision:
        raise HTTPException(status_code=409, detail=STALE_REVISION_ERROR)

    return trip, run


def place_edit_days(trip: TripDocument, edit: PlaceEdit) -> tuple[list[int], set[int], dict[str, Any] | None]:
    """장소 문서가 가져야 할 일차, 그중 이동만 하는 날, 함께 저장할 바뀐 여행 입력(바꾸지 않으면 None).

    AI 계획은 여행 입력의 기간대로다. 직접 일정은 날짜를 정했으면 그 기간만큼, 정하지 않았으면 문서의 일차 수
    (1일~최대 일수)대로이고, 입출국 시각이 없어 이동만 하는 날은 없다.
    """
    if trip.mode == "ai":
        # AI 계획의 날짜·일차 수를 바꾸면 이미 만든 동선 결과와 일차가 어긋난다
        if edit.trip_dates is not None:
            raise HTTPException(status_code=422, detail="AI로 만든 여행은 날짜와 일차 수를 바꿀 수 없습니다.")
        trip_days = TripPeriod.model_validate(trip.input).trip_days()
        return (
            [trip_day.day for trip_day in trip_days],
            {trip_day.day for trip_day in trip_days if trip_day.move_only},
            None,
        )

    manual = ManualTripInput.model_validate(trip.input)
    trip_input = None
    if edit.trip_dates is not None:
        try:
            manual = ManualTripInput.model_validate({**trip.input, **edit.trip_dates.model_dump()})
        except ValidationError as error:
            # 날짜 검증(출국일이 입국일보다 앞, 최대 기간)의 이유만 보여 준다
            raise HTTPException(
                status_code=422,
                detail=" ".join(item["msg"].removeprefix("Value error, ") for item in error.errors()),
            ) from error
        trip_input = manual.model_dump(mode="json")

    day_count = manual.day_count()
    if day_count is None:
        day_count = len(edit.result.days)
        if not 1 <= day_count <= MAX_TRIP_DAYS:
            raise HTTPException(
                status_code=422,
                detail=f"직접 일정은 1일부터 최대 {MAX_TRIP_DAYS}일까지 만들 수 있습니다.",
            )

    return list(range(1, day_count + 1)), set(), trip_input


def check_places_edit(
    request: Request,
    trip: TripDocument,
    edited: PlacesDocument,
    day_numbers: list[int],
    move_only_days: set[int],
) -> PlacesDocument:
    """고친 장소 문서를 확인하고, A의 기록은 화면이 보낸 값 대신 저장된 값을 그대로 둔다. 어긋나면 422.

    day_numbers·move_only_days는 저장할 여행의 일차와 그중 이동만 하는 날이다(place_edit_days).
    모든 일차가 순서대로 한 번씩 있어야 하고, 이동만 하는 날에는 관광지가 없어야 한다.
    같은 장소(관광지·식당·카페·바)는 여행에 한 번만 넣을 수 있다(B가 그날 관광지 정보를 장소 ID로 묶는다).
    식당·카페·바는 직접 일정에만 넣을 수 있다.
    요청 장소 번호는 그 번호로 요청한 장소에만 붙는다.
    AI 계획은 숙소·공항을 비울 수 없고(B가 쓴다), 정한 공항은 공항 목록에 있어야 한다.
    """
    stored = STAGE_OUTPUT_ADAPTERS["places"].validate_python(trip.places)

    if [day_places.day for day_places in edited.days] != day_numbers:
        raise HTTPException(status_code=422, detail="모든 일차의 관광지를 일차 순서대로 한 번씩 넣어 주세요.")

    places_on_move_only_days = [
        day_places.day for day_places in edited.days if day_places.day in move_only_days and day_places.places
    ]
    if places_on_move_only_days:
        raise HTTPException(
            status_code=422,
            detail=(
                "이동만 하는 날에는 관광지를 넣을 수 없습니다: "
                f"{', '.join(f'{day}일차' for day in places_on_move_only_days)}"
            ),
        )

    places = [place for day_places in edited.days for place in day_places.places]
    place_counts = Counter(place.place_id for place in places)
    duplicated = list(dict.fromkeys(place.place_name for place in places if place_counts[place.place_id] > 1))
    if duplicated:
        raise HTTPException(status_code=422, detail=f"같은 장소가 두 번 들어 있습니다: {', '.join(duplicated)}")

    # AI 계획의 장소는 관광지만이다. 식당은 동선 단계에서 고르고, 카페·바는 관광지로 넣는다(B는 장소 문서의 관광지로 동선을 짠다)
    if trip.mode == "ai" and any(place.kind != "attraction" for place in places):
        raise HTTPException(
            status_code=422,
            detail="AI로 만든 여행의 장소에는 관광지만 넣을 수 있습니다. 식당은 동선 단계에서 고릅니다.",
        )

    # 직접 일정 만들기에는 요청 장소가 없다
    requested_place_ids = (
        {requested.request_id: requested.place_id for requested in stored.ai_notes.requested_places}
        if stored.ai_notes
        else {}
    )
    mismatched = [
        place.place_name
        for place in places
        if place.request_id is not None and requested_place_ids.get(place.request_id) != place.place_id
    ]
    if mismatched:
        raise HTTPException(
            status_code=422,
            detail=f"요청 장소 번호가 요청한 장소와 맞지 않습니다: {', '.join(mismatched)}",
        )

    if trip.mode == "ai" and None in (edited.hotel, edited.arrival_airport, edited.departure_airport):
        raise HTTPException(status_code=422, detail="AI로 만든 여행은 숙소와 입국·출국 공항을 비울 수 없습니다.")

    airports = [airport for airport in (edited.arrival_airport, edited.departure_airport) if airport is not None]
    if airports:
        airport_place_ids = {airport.place_id for airport in request.app.state.services.airports.list_candidates()}
        unknown_airports = sorted({
            airport.place_name for airport in airports if airport.place_id not in airport_place_ids
        })
        if unknown_airports:
            raise HTTPException(status_code=422, detail=f"공항 목록에 없는 공항입니다: {', '.join(unknown_airports)}")

    return edited.model_copy(update={"ai_notes": stored.ai_notes})


def resolve_confirm_days(trip: TripDocument, stage: RunStage, days: list[int] | None) -> list[int] | None:
    """확정할 때 고른 일차를 확인하고 중복 없이 정렬한다. 고르지 않으면 모든 일차(None)다."""
    if days is None:
        return None

    # 처음 실행하는 단계에서 일부 날짜만 계산하면 나머지 날의 결과가 비어 버린다
    if getattr(trip, stage) is None:
        raise HTTPException(status_code=422, detail="처음 실행하는 단계는 날짜를 고를 수 없습니다.")

    trip_days = {trip_day.day for trip_day in TripPeriod.model_validate(trip.input).trip_days()}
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


def keep_next_stage(request: Request, trip: TripDocument, run: TripRun | None, next_stage: RunStage) -> TripWithRun:
    """단계를 다시 확정했는데 바뀐 날이 없어 다음 단계 결과를 그대로 쓴다.

    문서 단계가 다음 단계보다 앞이면 실행 없이 다음 단계로 넘기고, 이미 다음 단계 이후이면 그대로 둔다.
    응답의 실행은 가장 최근 실행이다.
    """
    if STAGE_ORDER.index(trip.stage) >= STAGE_ORDER.index(next_stage):
        return TripWithRun(trip=trip, run=run)

    saved = request.app.state.trips.advance_stage(trip.id, next_stage, trip.revision)
    if saved is None:
        raise HTTPException(status_code=409, detail=OVERLAPPED_REQUEST_ERROR)

    return TripWithRun(trip=saved, run=run)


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


@router.post("/trips/manual", status_code=201)
def create_manual_trip(manual: ManualTripInput, request: Request) -> TripWithRun:
    """직접 일정 만들기: 지역(과 정했으면 날짜)으로 모든 날이 빈 장소 문서의 여행을 만든다. 실행은 만들지 않는다.

    날짜를 정하지 않았으면 1일차 하나로 시작하고, 숙소·공항은 비워 둔 채 장소 화면에서 고른다.
    """
    places = PlacesDocument(
        days=[DayPlaces(day=day, places=[]) for day in range(1, (manual.day_count() or 1) + 1)],
    )
    trip = request.app.state.trips.create_manual_trip(
        manual.model_dump(mode="json"),
        STAGE_OUTPUT_ADAPTERS["places"].dump_python(places, mode="json"),
    )

    return TripWithRun(trip=trip, run=None)


@router.get("/trips/{trip_id}")
def get_trip(trip_id: UUID, request: Request) -> TripWithRun:
    """새로고침 때 링크의 여행 ID로 문서와 최근 실행, 화면 상태를 복원한다."""
    state = request.app.state

    trip = state.trips.get_trip(trip_id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    return TripWithRun(trip=trip, run=state.runner.fail_if_orphaned(state.trips.get_latest_run(trip_id)))


@router.patch("/trips/{trip_id}")
def edit_trip(trip_id: UUID, edit: TripEdit, request: Request) -> TripWithRun:
    """고친 단계 결과를 저장한다. 지금 단계나 그 앞 단계만 고칠 수 있다.

    고치면 문서 단계가 그 단계로 돌아가고 뒤 단계 결과는 남는다. 다시 계산하려면 고친 단계를 확정한다.
    장소는 일차·관광지·숙소·공항을 확인하고(422), A의 기록은 저장된 값을 그대로 둔다.
    직접 일정에서 날짜를 정하거나 바꿨으면 받은 날짜로 여행 입력도 함께 저장한다.
    동선은 날짜별 방문 순서와 식사만 받아 확인한 뒤(422) 저장된 동선 결과에 합친다.
    """
    trip, run = load_trip_for_change(request, trip_id, edit.revision)

    if STAGE_ORDER.index(edit.stage) > STAGE_ORDER.index(trip.stage):
        raise HTTPException(status_code=409, detail="아직 확인할 차례가 아닌 단계는 수정할 수 없습니다.")

    trip_input = None
    if isinstance(edit, PlaceEdit):
        day_numbers, move_only_days, trip_input = place_edit_days(trip, edit)
        result = check_places_edit(request, trip, edit.result, day_numbers, move_only_days)
    else:
        result = apply_route_edit(
            STAGE_OUTPUT_ADAPTERS["routes"].validate_python(trip.routes),
            edit.days,
            request.app.state.services.restaurants,
        )

    saved = request.app.state.trips.save_edit(
        trip_id,
        edit.stage,
        STAGE_OUTPUT_ADAPTERS[edit.stage].dump_python(result, mode="json"),
        edit.revision,
        trip_input,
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
    response: Response,
) -> TripWithRun:
    """확정한 단계로 다음 단계(places → B 동선 계획, routes → C 시간표)를 실행한다.

    다음 단계 결과가 있으면 앞 단계 결과가 바뀐 날을 다시 만든다
    (장소 확정은 동선 입력이 바뀌었거나 동선이 실패한 날, 동선 확정은 시간표가 지금 동선을 반영하지 않거나 시간표가 실패한 날).
    날짜를 고르면 고른 날에 바뀐 날을 더한다. 고른 날만 만들고 단계를 넘기면 다른 날의 편집이 반영되지 않은 채 남는다.
    실패한 날 다시 만들기도 날짜를 넣어 부르므로
    (동선이 실패한 날은 places, 시간표가 실패한 날은 routes 확정) 문서 단계가 더 뒤에 있어도 받는다.
    날짜 없이 확정했는데 바뀐 날이 없으면 다음 단계 결과가 그대로 맞으므로 실행하지 않고 끝낸다(200).
    """
    trip, run = load_trip_for_change(request, trip_id, confirm.revision)
    next_stage = NEXT_STAGE[stage]

    # 직접 일정의 동선·시간표 자동 만들기는 아직 없다(일정 밀도 같은 AI 계획 입력도 받지 않았다)
    if trip.mode == "manual":
        raise HTTPException(status_code=409, detail="직접 만든 일정은 아직 동선을 자동으로 만들 수 없습니다.")

    # 장소를 고쳐 문서 단계가 places로 돌아갔는데 동선을 확정하는 경우 등
    if STAGE_ORDER.index(trip.stage) < STAGE_ORDER.index(stage):
        raise HTTPException(status_code=409, detail="아직 확정할 수 없는 단계입니다.")

    days = resolve_confirm_days(trip, next_stage, confirm.days)

    # 시간표는 동선 계획이 있는 날만 만들 수 있다. 날짜를 고르지 않았으면 여행에 동선 계획이 하나라도 있어야 한다
    if stage == "routes" and not any(
        days is None or plan["daily_input"]["day"] in days
        for plan in trip.routes["assigned_daily_plans"]
    ):
        raise HTTPException(status_code=422, detail="고른 날짜에 확정할 동선이 없습니다.")

    # 다음 단계 결과가 있으면 바뀐 날을 다시 만든다. 날짜를 골랐으면 고른 날에 더한다.
    # 시간표의 바뀐 날에는 동선이 실패해 예전 시간표만 지울 날도 들어 있을 수 있다
    if getattr(trip, next_stage) is not None:
        days = sorted(set(days or []) | set(find_changed_days(trip, next_stage)))
        if not days:
            response.status_code = 200
            return keep_next_stage(request, trip, run, next_stage)

    return submit_run(request, trip, next_stage, days)


@router.get("/trips/{trip_id}/runs/{run_id}")
def get_run(trip_id: UUID, run_id: UUID, request: Request) -> TripRun:
    """화면이 진행 상태를 주기적으로 조회한다. 다른 여행의 실행은 찾지 않는다."""
    state = request.app.state
    run = state.runner.fail_if_orphaned(state.trips.get_run(trip_id, run_id))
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
