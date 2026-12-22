"""여행 API: 생성(AI 추천 일정·직접 일정), 문서·실행 상태 조회, 일정 저장, AI 동선과 시간표 만들기, 다시 시도,
만들 수 있는지 미리 확인, 입력 화면의 일차 판정, 여행 화면 카드의 장소 사진, 내 여행 목록과 여행 지우기.

입력 화면의 일차 판정 말고는 로그인해야 쓸 수 있다(401). 여행은 만든 계정(주인)만 보고 고치며,
남의 여행은 없는 여행과 똑같이 404로 답한다.

여행은 일정 문서(일차별 장소·순서·식당·머무는 시간, 숙소·공항)와 시간표로 이루어진다. AI 추천 일정은 장소 계획이 끝나면
일정이 생기고, 직접 일정은 화면의 초안을 처음 저장할 때 만든다. 그 뒤로는 둘을 똑같이 다룬다:
일정을 고쳐 저장하고, 원하면 AI로 순서와 식당을 정하고, 일정의 순서대로 시간표를 만든다(AI 동선 없이도 만든다).
시간표가 있으면 일정이 달라진 날만 다시 만들고, 여행 날짜를 바꾸면 시간표를 지운다.

AI 기능을 열지 않은 서버(설정 ai_enabled)는 AI 실행(장소 계획·동선)을 만들지 않는다(403). 시간표와 이미 만든 여행은 그대로 쓴다.
AI 실행을 만들 때마다 AI 사용권 1회를 쓰고, 남은 횟수가 없으면 실행을 만들지 않는다(429).
AI를 쓰지 않는 시간표와 제한 없는 계정(마스터)은 세지 않는다.
실패한 날만 다시 만드는 실행은 사용권을 쓰지 않고, 사용권을 쓴 실행이 실패로 끝나면 돌려준다. 둘을 합쳐 하루 AI_FREE_RUNS_DAILY번까지이고,
다 쓰면 다시 만들 때 사용권을 쓰고 실패해도 돌려주지 않는다(서버 문제로 끊긴 실행은 늘 돌려준다).
AI 최대 일수(설정 ai_max_trip_days)는 AI 추천 일정을 새로 만들 때와 AI 동선을 만들 때만 확인한다.
입력 모델의 검증은 저장된 여행을 읽을 때도 돌아서, 거기서 막으면 이미 만든 더 긴 여행이 열리지 않는다.

일정 저장·만들기·다시 시도는 대기·실행 중인 실행이 없고 화면이 가진 revision이 문서와 같을 때만 받는다(409).
확인한 뒤 쓰기 전에 다른 요청이 끼어들어도 저장소가 쓰는 순간에 revision과 실행 중 여부를 다시 확인한다.
실행을 읽을 때 작업 스레드가 오류로 끝나 대기·실행 중으로 남은 실행은 실패로 바꿔 보여 준다.
"""

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, ValidationError

from backend.api.auth import AuthUser, CurrentUser
from backend.api.itinerary_rules import (
    PlanGoal,
    TripProblem,
    check_itinerary,
    day_names,
    forget_stays_of_changed_activities,
    plan_problems,
    validation_reason,
)
from backend.graphs.pipeline import find_changed_schedule_days
from backend.models.itinerary import Itinerary
from backend.models.place_photos import TripPhotos
from backend.models.trip_days import TripDay
from backend.models.trip_document import RunStage, TripDocument, TripRun
from backend.models.trip_input import ManualTripInput, TravelPlanningInput, TripPeriod, TripSettings
from backend.repositories.ai_credits import AiCharge, NoAiCredits, korea_today

router = APIRouter(tags=["trips"])

ACTIVE_RUN_ERROR = "실행 중인 작업이 끝난 뒤에 다시 시도해 주세요."
STALE_REVISION_ERROR = "다른 곳에서 여행이 바뀌었습니다. 새로고침한 뒤 다시 시도해 주세요."
# 확인한 뒤 쓰기 전에 다른 요청이 문서를 바꾸거나 실행을 시작한 경우
OVERLAPPED_REQUEST_ERROR = "다른 요청과 겹쳐 처리하지 못했습니다. 새로고침한 뒤 다시 시도해 주세요."
# AI 장소 계획이 끝나기 전이라 아직 일정이 없는 여행
NO_ITINERARY_ERROR = "장소 계획이 끝난 뒤에 다시 시도해 주세요."
# 내 여행을 한 번에 받는 최대 수(내 여행 페이지 한 쪽)
MY_TRIPS_MAX_LIMIT = 6
NO_AI_CREDITS_ERROR = "오늘 AI 플래닝 횟수를 다 썼어요. 내일 3회가 채워져요."
# AI 기능을 열지 않은 서버. 화면의 '개발 중' 창과 같은 말이다
AI_NOT_OPEN_ERROR = "AI 기능은 아직 개발 중이에요."

# 문서의 단계: AI 장소 계획 전(input), 일정(plan), 시간표까지 만들고 그 뒤로 일정이 달라지지 않음(schedule, 만들지 못한 날만 있어도)
TripStage = Literal["input", "plan", "schedule"]
# 화면 상태: 실행 중·확인 대기·실패·완료
TripStatus = Literal["running", "review", "failed", "done"]


class TripView(BaseModel):
    id: UUID
    mode: Literal["ai", "manual"]
    stage: TripStage
    revision: int = Field(description="저장할 때마다 1씩 오르는 문서 버전. 저장하거나 만들 때 함께 보낸다")
    input: dict[str, Any]
    itinerary: dict[str, Any] | None
    ai_routed: bool = Field(description="AI로 동선을 최적화한 적이 있는지. 화면이 권할 다음 행동(파란 버튼)을 정하는 데만 쓴다")
    schedule: dict[str, Any] | None
    created_at: datetime
    updated_at: datetime


class TripWithRun(BaseModel):
    trip: TripView
    run: TripRun | None = Field(
        description="생성·만들기·다시 시도 응답은 새 실행, 그 밖의 응답은 가장 최근 실행. 실행 기록이 없는 직접 일정은 None",
    )
    status: TripStatus
    trip_days: list[TripDay] | None = Field(
        description="일차별 날짜·활동 가능 시간·끼니와 이동만 하는 날. 날짜나 입출국 시각을 정하지 않은 직접 일정은 None",
    )
    changed_days: list[int] | None = Field(
        description="시간표가 지금 일정과 다르거나 시간표를 만들지 못한 일차. 시간표가 없으면 None",
    )


def trip_view(trip: TripDocument, run: TripRun | None) -> TripWithRun:
    """화면에 보여 줄 여행. 단계와 상태, 시간표를 다시 만들 날은 문서에서 계산한다.

    실패한 뒤 문서가 바뀌었으면(일정 저장 등) 그 실패는 지난 일이라 문서로 상태를 정한다.
    """
    stage: TripStage = "input" if trip.itinerary is None else "plan"
    changed_days = None
    if trip.schedule is not None:
        changed_days = find_changed_schedule_days(trip)
        if set(changed_days) <= {failure["day"] for failure in trip.schedule["failed_schedule_days"]}:
            stage = "schedule"

    status: TripStatus = "done" if stage == "schedule" else "review"
    if run is not None and run.status in ("queued", "running"):
        status = "running"
    elif run is not None and run.status == "failed" and run.base_revision == trip.revision:
        status = "failed"

    return TripWithRun(
        trip=TripView(
            stage=stage,
            ai_routed=trip.itinerary is not None and any(day["ai_routed"] for day in trip.itinerary["days"]),
            **trip.model_dump(),
        ),
        run=run,
        status=status,
        trip_days=TripSettings.model_validate(trip.input).trip_days(),
        changed_days=changed_days,
    )


class RevisionRequest(BaseModel):
    revision: int = Field(description="화면이 가진 문서 revision. 문서와 다르면 409")


class TripEdit(RevisionRequest):
    input: TripSettings = Field(description="여행 날짜·시각·페이스. 여행 입력의 나머지 칸은 저장된 값을 그대로 둔다")
    itinerary: Itinerary = Field(description="고친 일정 문서 전체")


class RoutesRequest(RevisionRequest):
    days: list[int] | None = Field(
        default=None,
        min_length=1,
        description="다시 최적화할 일차. 비우면 이동만 하는 날을 뺀 모든 일차",
    )


class PlanCheck(BaseModel):
    goal: PlanGoal = Field(description="AI 동선(routes) 또는 시간표(schedule)")
    input: TripSettings = Field(description="만들기 창에 넣은 시각·페이스(아직 저장하지 않은 값). 날짜는 저장된 값으로 본다")


def load_trip_for_change(
    request: Request,
    trip_id: UUID,
    owner_id: UUID,
    revision: int,
) -> tuple[TripDocument, TripRun | None]:
    """일정 저장·만들기·다시 시도 전에 문서와 최근 실행(직접 일정은 없을 수 있다)을 읽는다.

    없는 여행이나 남의 여행이면 404, 대기·실행 중인 실행이 있거나 화면의 revision이 문서와 다르면 409.
    작업 스레드가 오류로 끝나 대기·실행 중으로 남은 실행은 실패로 바꾼 뒤 본다.
    """
    trips = request.app.state.trips

    trip = trips.get_owned_trip(trip_id, owner_id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    run = request.app.state.runner.fail_if_orphaned(trips.get_latest_run(trip_id))
    if run is not None and run.status in ("queued", "running"):
        raise HTTPException(status_code=409, detail=ACTIVE_RUN_ERROR)

    if trip.revision != revision:
        raise HTTPException(status_code=409, detail=STALE_REVISION_ERROR)

    return trip, run


def stored_itinerary(trip: TripDocument) -> Itinerary:
    """저장된 일정. 장소 계획이 끝나지 않아 아직 없으면 409."""
    if trip.itinerary is None:
        raise HTTPException(status_code=409, detail=NO_ITINERARY_ERROR)
    return Itinerary.model_validate(trip.itinerary)


def check_period(settings: TripSettings) -> None:
    """저장할 날짜와 시각이 서로 맞는지 확인한다(출국이 입국보다 빠르거나 모든 날이 이동만 하는 날이면 422)."""
    try:
        settings.trip_days()
    except ValidationError as error:
        raise HTTPException(status_code=422, detail=validation_reason(error)) from error


def check_plan(request: Request, trip: TripDocument, goal: PlanGoal, days: list[int] | None) -> None:
    """저장된 일정으로 AI 동선이나 시간표를 만들 수 있는지 확인한다. 만들 수 없으면 이유를 모두 이어 422."""
    state = request.app.state
    settings = TripSettings.model_validate(trip.input)
    if settings.entry_time is None:
        raise HTTPException(status_code=422, detail="입출국 시각을 정해 주세요.")
    if goal == "routes" and settings.pace is None:
        raise HTTPException(status_code=422, detail="여행 페이스를 정해 주세요.")

    problems = plan_problems(
        goal, settings, stored_itinerary(trip), days,
        state.services.restaurants, state.services.place_opening_hours, state.ai_max_trip_days,
    )
    if problems:
        raise HTTPException(status_code=422, detail=" ".join(problem.message for problem in problems))


def require_ai(request: Request) -> None:
    """AI 기능을 열지 않은 서버면 403."""
    if not request.app.state.ai_enabled:
        raise HTTPException(status_code=403, detail=AI_NOT_OPEN_ERROR)


def ai_charge(request: Request, user: AuthUser) -> AiCharge | None:
    """AI 실행에 쓸 사용권(계정과 오늘 날짜). 제한 없는 계정(마스터)은 세지 않아 None이다."""
    if user.id in request.app.state.unlimited_ai_users:
        return None
    return AiCharge(owner_id=user.id, today=korea_today())


def failed_route_days(trip: TripDocument) -> set[int]:
    """AI 동선이 실패한 날. 일정이 있는 문서에만 쓴다."""
    return {day["day"] for day in trip.itinerary["days"] if day["route_failure"] is not None}


def submit_run(
    request: Request,
    trip: TripDocument,
    stage: RunStage,
    days: list[int] | None,
    user: AuthUser,
) -> TripWithRun:
    """화면이 본 문서 revision으로 실행을 만들고 백그라운드 실행을 시작한다. 실행 결과는 기다리지 않는다.

    AI 기능을 열지 않은 서버면 AI 실행을 만들지 않는다(403).
    AI 실행을 만들 때 사용권 1회를 쓰고, 남은 횟수가 없으면 실행을 만들지 않는다(429).
    동선이 실패한 날만 다시 만드는 실행은 오늘 무료 횟수가 남아 있으면 사용권 대신 무료 1번을 쓴다.
    시간표는 AI를 쓰지 않아 사용권도 무료 횟수도 쓰지 않는다.
    """
    state = request.app.state
    charge = None
    if stage != "schedule":
        require_ai(request)
        charge = ai_charge(request, user)
    # 날짜를 고르지 않은 실행(장소 계획, 처음 만드는 동선)은 모든 날을 만들어 늘 사용권을 쓴다
    failed_days_only = stage == "routes" and days is not None and failed_route_days(trip).issuperset(days)

    try:
        run = state.trips.create_run(trip.id, stage, days, trip.revision, charge, failed_days_only)
    except NoAiCredits as error:
        raise HTTPException(status_code=429, detail=NO_AI_CREDITS_ERROR) from error
    if run is None:
        raise HTTPException(status_code=409, detail=OVERLAPPED_REQUEST_ERROR)

    state.runner.submit(run)
    return trip_view(trip, run)


@router.post("/trips", status_code=201)
def create_trip(trip_input: TravelPlanningInput, user: CurrentUser, request: Request) -> TripWithRun:
    """입력을 검증하고 문서와 첫 실행(A 장소 계획)을 만든 뒤 백그라운드 실행을 시작한다. 실행 결과는 기다리지 않는다.

    AI 기능을 열지 않은 서버면 여행을 만들지 않는다(403).
    AI 최대 일수를 넘는 기간은 받지 않는다(422). AI 사용권 1회를 쓰고, 남은 횟수가 없으면 여행을 만들지 않는다(429).
    """
    require_ai(request)
    state = request.app.state

    if len(trip_input.trip_days()) > state.ai_max_trip_days:
        raise HTTPException(
            status_code=422,
            detail=f"AI 일정은 최대 {state.ai_max_trip_days - 1}박 {state.ai_max_trip_days}일까지 만들 수 있어요.",
        )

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

    try:
        trip, run = state.trips.create_trip_with_run(
            "ai", trip_input.model_dump(mode="json"), user.id, ai_charge(request, user)
        )
    except NoAiCredits as error:
        raise HTTPException(status_code=429, detail=NO_AI_CREDITS_ERROR) from error
    state.runner.submit(run)

    return trip_view(trip, run)


class ManualTripCreate(BaseModel):
    # 직접 일정 만들기 요청: 화면의 초안(처음 저장하기 전의 직접 일정)을 그대로 받는다
    input: ManualTripInput
    itinerary: Itinerary


@router.post("/trips/manual", status_code=201)
def create_manual_trip(draft: ManualTripCreate, user: CurrentUser, request: Request) -> TripWithRun:
    """직접 일정 만들기: 초안을 처음 저장할 때 그 내용으로 여행을 만든다. 실행은 만들지 않는다.

    일정은 저장할 때와 같은 규칙으로 확인한다(422).
    """
    state = request.app.state
    check_period(draft.input)
    itinerary = check_itinerary(draft.itinerary, None, draft.input, state.services.airports)
    trip = state.trips.create_manual_trip(
        draft.input.model_dump(mode="json"),
        itinerary.model_dump(mode="json"),
        user.id,
    )

    return trip_view(trip, None)


class MyTrips(BaseModel):
    trips: list[TripWithRun] = Field(description="최근에 고친 순으로 offset부터 limit개. 여행마다 가장 최근 실행과 화면 상태")
    total: int = Field(description="내 여행 전체 수. 화면이 쪽 수를 계산한다")


@router.get("/trips")
def list_my_trips(
    user: CurrentUser,
    request: Request,
    limit: Annotated[int, Query(ge=1, le=MY_TRIPS_MAX_LIMIT, description="받을 여행 수")],
    offset: Annotated[int, Query(ge=0, description="앞에서 건너뛸 여행 수")] = 0,
) -> MyTrips:
    """내 여행: 로그인한 계정의 여행을 최근에 고친 순으로 돌려준다. 메인은 앞의 3개, 내 여행 페이지는 6개씩 받는다."""
    state = request.app.state
    trips, total = state.trips.list_owned_trips(user.id, offset, limit)
    return MyTrips(
        trips=[trip_view(trip, state.runner.fail_if_orphaned(run)) for trip, run in trips],
        total=total,
    )


@router.get("/trips/{trip_id}")
def get_trip(trip_id: UUID, user: CurrentUser, request: Request) -> TripWithRun:
    """새로고침 때 링크의 여행 ID로 문서와 최근 실행, 화면 상태를 복원한다."""
    state = request.app.state

    trip = state.trips.get_owned_trip(trip_id, user.id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    return trip_view(trip, state.runner.fail_if_orphaned(state.trips.get_latest_run(trip_id)))


@router.delete("/trips/{trip_id}", status_code=204)
def delete_trip(trip_id: UUID, user: CurrentUser, request: Request) -> None:
    """내 여행에서 여행을 지운다. 찜한 식당과 실행 기록도 함께 지운다. AI가 만드는 중인 여행은 지우지 않는다(409)."""
    state = request.app.state

    if not state.trips.owns_trip(trip_id, user.id):
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    run = state.runner.fail_if_orphaned(state.trips.get_latest_run(trip_id))
    if run is not None and run.status in ("queued", "running"):
        raise HTTPException(status_code=409, detail=ACTIVE_RUN_ERROR)

    if not state.trips.delete_trip(trip_id, user.id):
        raise HTTPException(status_code=409, detail=OVERLAPPED_REQUEST_ERROR)


def trip_photo_place_ids(trip: TripDocument) -> list[str]:
    """여행 화면 카드에 사진을 보여 줄 장소 ID: 일정의 들를 곳(동선에서 뺀 곳 포함)과 식당, 시간표의 들를 곳과 식당. 숙소·공항은 뺀다.

    일정을 고친 뒤 시간표를 아직 다시 만들지 않았으면 시간표에만 있는 곳도 있다. 같은 장소는 처음 나온 순서대로 한 번만 넣는다.
    """
    place_ids = []
    if trip.itinerary is not None:
        for day in Itinerary.model_validate(trip.itinerary).days:
            place_ids += [stop.place_id for stop in day.visits_with_excluded()]
            place_ids += [meal.restaurant.google_place_id for meal in day.meals() if meal.restaurant is not None]
    for route in trip.schedule["daily_routes"] if trip.schedule else []:
        visits = [leg["destination"] for leg in route["transit_legs"]]
        # 추천 식당이 없는 식사의 장소는 근처 장소다(숙소나 공항일 수 있다)
        place_ids += [
            visit["place"]["place_id"]
            for visit in visits
            if visit["activity_type"] == "visit" or visit["place"]["place_type"] == "restaurant"
        ]
    return list(dict.fromkeys(place_ids))


@router.get("/trips/{trip_id}/photos")
def get_trip_photos(trip_id: UUID, user: CurrentUser, request: Request) -> TripPhotos:
    """여행 화면 카드의 장소 사진. 사진 표에 없는 장소는 이때 Google에서 받아 저장한다(장소마다 처음 한 번)."""
    state = request.app.state

    trip = state.trips.get_owned_trip(trip_id, user.id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    return TripPhotos(photos=state.services.place_photos.photos_for(trip_photo_place_ids(trip)))


@router.post("/trips/{trip_id}/check")
def check_trip(trip_id: UUID, check: PlanCheck, user: CurrentUser, request: Request) -> list[TripProblem]:
    """만들기 창: 저장한 일정과 창에 넣은 시각·페이스로 AI 동선이나 시간표를 만들 수 없는 이유를 미리 돌려준다(없으면 빈 목록).

    시각을 비워 보내면(창을 막 열어 고르기 전) 시각과 상관없는 이유만 돌려준다. 아무것도 저장하지 않는다.
    """
    state = request.app.state
    trip = state.trips.get_owned_trip(trip_id, user.id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    stored = TripSettings.model_validate(trip.input)
    settings = check.input.model_copy(update={"entry_date": stored.entry_date, "departure_date": stored.departure_date})
    return plan_problems(
        check.goal, settings, stored_itinerary(trip), None,
        state.services.restaurants, state.services.place_opening_hours, state.ai_max_trip_days,
    )


@router.patch("/trips/{trip_id}")
def edit_trip(trip_id: UUID, edit: TripEdit, user: CurrentUser, request: Request) -> TripWithRun:
    """고친 일정과 여행 날짜·시각·페이스를 저장한다. A의 기록은 저장된 값을 그대로 둔다.

    시간표는 남기고 달라진 날을 changed_days로 알린다. 여행 날짜를 바꾸면 요일과 일차가 모두 달라져 시간표를 지운다.
    """
    trip, run = load_trip_for_change(request, trip_id, user.id, edit.revision)
    state = request.app.state

    stored = stored_itinerary(trip)
    check_period(edit.input)
    itinerary = forget_stays_of_changed_activities(
        check_itinerary(edit.itinerary, stored, edit.input, state.services.airports), stored,
    )

    before = TripSettings.model_validate(trip.input)
    dates_changed = (edit.input.entry_date, edit.input.departure_date) != (before.entry_date, before.departure_date)
    saved = state.trips.save_edit(
        trip_id,
        {**trip.input, **edit.input.model_dump(mode="json")},
        itinerary.model_dump(mode="json"),
        edit.revision,
        clear_schedule=dates_changed,
    )
    if saved is None:
        raise HTTPException(status_code=409, detail=OVERLAPPED_REQUEST_ERROR)

    return trip_view(saved, run)


@router.post("/trips/{trip_id}/routes", status_code=202)
def create_routes(trip_id: UUID, body: RoutesRequest, user: CurrentUser, request: Request) -> TripWithRun:
    """저장한 일정으로 AI 동선을 만든다. 순서를 새로 정하고 빈 끼니에 식당을 넣으며, 고른 식당과 직접 고친 머무는 시간은 그대로 둔다.

    날짜를 고르면 그 일차만 다시 만든다(실패한 날 다시 만들기도 날짜를 넣어 부른다).
    """
    trip, _ = load_trip_for_change(request, trip_id, user.id, body.revision)
    check_plan(request, trip, "routes", body.days)

    days = None
    if body.days is not None:
        days = sorted(set(body.days))
        open_days = {trip_day.day for trip_day in TripSettings.model_validate(trip.input).trip_days() if not trip_day.move_only}
        if blocked := [day for day in days if day not in open_days]:
            raise HTTPException(status_code=422, detail=f"동선을 만들 수 없는 날이 있습니다: {day_names(blocked)}")

    return submit_run(request, trip, "routes", days, user)


@router.post("/trips/{trip_id}/schedule", status_code=202)
def create_schedule(
    trip_id: UUID,
    body: RevisionRequest,
    user: CurrentUser,
    request: Request,
    response: Response,
) -> TripWithRun:
    """저장한 일정의 순서와 머무는 시간으로 시간표를 만든다. AI를 쓰지 않는다.

    시간표가 있으면 일정이 달라졌거나 시간표를 만들지 못한 날만 다시 만들고, 그런 날이 없으면 실행하지 않고 끝낸다(200).
    """
    trip, run = load_trip_for_change(request, trip_id, user.id, body.revision)
    check_plan(request, trip, "schedule", None)

    days = None if trip.schedule is None else find_changed_schedule_days(trip)
    if days == []:
        response.status_code = 200
        return trip_view(trip, run)

    return submit_run(request, trip, "schedule", days, user)


@router.get("/trips/{trip_id}/runs/{run_id}")
def get_run(trip_id: UUID, run_id: UUID, user: CurrentUser, request: Request) -> TripRun:
    """화면이 진행 상태를 주기적으로 조회한다. 다른 여행의 실행은 찾지 않는다."""
    state = request.app.state
    if not state.trips.owns_trip(trip_id, user.id):
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    run = state.runner.fail_if_orphaned(state.trips.get_run(trip_id, run_id))
    if run is None:
        raise HTTPException(status_code=404, detail="실행 기록을 찾을 수 없습니다.")

    return run


@router.post("/trips/{trip_id}/runs/{run_id}/retry", status_code=202)
def retry_run(trip_id: UUID, run_id: UUID, retry: RevisionRequest, user: CurrentUser, request: Request) -> TripWithRun:
    """실패한 실행을 같은 단계·일차로 다시 실행한다. 화면 상태가 실패일 때 가장 최근 실행만 받는다."""
    trip, latest = load_trip_for_change(request, trip_id, user.id, retry.revision)

    if request.app.state.trips.get_run(trip_id, run_id) is None:
        raise HTTPException(status_code=404, detail="실행 기록을 찾을 수 없습니다.")

    if latest.id != run_id or latest.status != "failed" or latest.base_revision != trip.revision:
        raise HTTPException(status_code=409, detail="다시 시도할 수 있는 실행이 아닙니다.")

    return submit_run(request, trip, latest.stage, latest.days, user)


@router.post("/trip-days")
def check_trip_days(period: TripPeriod) -> list[TripDay]:
    """입력 화면이 생성 전에 일차별 활동 가능 시간과 이동만 하는 날을 안내하는 데 쓴다."""
    return period.trip_days()
