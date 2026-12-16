"""여행 API: 생성(AI 계획·직접 일정), 문서·실행 상태 조회, 편집 저장, 단계 확정, 다시 시도, 입력 화면의 일차 판정,
직접 일정 AI 창의 미리 확인, 여행 화면 카드의 장소 사진, 내 여행 목록과 여행 지우기.

입력 화면의 일차 판정 말고는 로그인해야 쓸 수 있다(401). 여행은 만든 계정(주인)만 보고 고치며,
남의 여행은 없는 여행과 똑같이 404로 답한다.

AI 실행(장소 계획·동선·시간표)을 만들 때마다 AI 사용권 1회를 쓰고, 남은 횟수가 없으면 실행을 만들지 않는다(429).
제한 없는 계정(마스터)은 세지 않는다.
실패한 날만 다시 만드는 실행은 사용권을 쓰지 않고, 사용권을 쓴 실행이 실패로 끝나면 돌려준다. 둘을 합쳐 하루 AI_FREE_RUNS_DAILY번까지이고,
다 쓰면 다시 만들 때 사용권을 쓰고 실패해도 돌려주지 않는다(서버 문제로 끊긴 실행은 늘 돌려준다).
AI 최대 일수(설정 ai_max_trip_days)는 AI 계획을 새로 만들 때와 직접 일정으로 AI 동선을 만들 때만 확인한다.
입력 모델의 검증은 저장된 여행을 읽을 때도 돌아서, 거기서 막으면 이미 만든 더 긴 여행이 열리지 않는다.

편집 저장·확정·다시 시도는 대기·실행 중인 실행이 없고 화면이 가진 revision이 문서와 같을 때만 받는다(409).
확인한 뒤 쓰기 전에 다른 요청이 끼어들어도 저장소가 쓰는 순간에 revision과 실행 중 여부를 다시 확인한다.
실행을 읽을 때 작업 스레드가 오류로 끝나 대기·실행 중으로 남은 실행은 실패로 바꿔 보여 준다.
직접 일정은 화면의 초안을 처음 저장할 때 만들고, 실행 기록 없이 장소 단계로 시작한다.
날짜·숙소·공항·AI 설정(입출국 시각·페이스)을 정하면 장소를 확정해 AI로 동선·시간표를 만든다.
AI 창은 저장하지 않은 AI 설정으로 만들 수 없는 이유를 미리 받는다.
동선을 만든 뒤 날짜·일차 수를 바꾸면 동선·시간표를 지운다(새 날짜로 AI 동선을 다시 만들 수 있다).
"""

from collections import Counter
from datetime import date
from itertools import permutations
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field, ValidationError, computed_field

from backend.api.auth import AuthUser, CurrentUser
from backend.api.route_edit import DayRouteEdit, apply_route_edit
from backend.graphs.pipeline import STAGE_OUTPUT_ADAPTERS, find_changed_days, route_planning_input
from backend.models.place_photos import TripPhotos
from backend.models.places import PlacesDocument, TripPlace
from backend.models.trip_days import MealType, TripDay, required_meals
from backend.models.trip_document import (
    RunStage,
    TripDocument,
    TripRun,
    TripStage,
    TripStatus,
    trip_status,
)
from backend.models.trip_input import (
    ManualAiSettings,
    ManualTripInput,
    Prefecture,
    RoutePlanningInput,
    TravelPlanningInput,
    TripPeriod,
)
from backend.repositories.ai_credits import AiCharge, NoAiCredits, korea_today
from backend.repositories.restaurants import RestaurantRepository
from backend.rules import (
    MAX_ACTIVITY_LENGTH,
    MAX_PLACE_ADDRESS_LENGTH,
    MAX_PLACE_NAME_LENGTH,
    MAX_PLACES_PER_DAY,
    MAX_TRIP_DAYS,
    MEAL_MINUTES,
    MEAL_START_WINDOWS,
)
from backend.services.restaurant_candidates import load_restaurant_details

router = APIRouter(tags=["trips"])

# 문서 단계 순서. 앞 단계를 고치면 문서 단계가 그 단계로 돌아간다
STAGE_ORDER: list[TripStage] = ["input", "places", "routes", "schedule"]
# 확정한 단계 다음에 실행하는 단계
NEXT_STAGE: dict[str, Literal["routes", "schedule"]] = {"places": "routes", "routes": "schedule"}

ACTIVE_RUN_ERROR = "실행 중인 작업이 끝난 뒤에 다시 시도해 주세요."
STALE_REVISION_ERROR = "다른 곳에서 여행이 바뀌었습니다. 새로고침한 뒤 다시 시도해 주세요."
# 확인한 뒤 쓰기 전에 다른 요청이 문서를 바꾸거나 실행을 시작한 경우
OVERLAPPED_REQUEST_ERROR = "다른 요청과 겹쳐 처리하지 못했습니다. 새로고침한 뒤 다시 시도해 주세요."
# 내 여행을 한 번에 받는 최대 수(내 여행 페이지 한 쪽)
MY_TRIPS_MAX_LIMIT = 6
NO_AI_CREDITS_ERROR = "오늘 AI 플래닝 횟수를 다 썼어요. 내일 3회가 채워져요."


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
            "장소 문서와 함께 저장한다. 동선이 있으면 동선·시간표를 지운다. AI 계획은 보낼 수 없다"
        ),
    )
    ai_settings: ManualAiSettings | None = Field(
        default=None,
        description=(
            "직접 일정의 AI 창에서 받은 입출국 시각·하루 시작 시각·페이스. 장소 문서와 함께 여행 입력에 저장한다. "
            "날짜를 정한 직접 일정만 보낼 수 있고, 시각이 기간과 맞지 않으면 422다"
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


def load_trip_for_change(
    request: Request,
    trip_id: UUID,
    owner_id: UUID,
    revision: int,
) -> tuple[TripDocument, TripRun | None]:
    """편집 저장·확정·다시 시도 전에 문서와 최근 실행(직접 일정은 없을 수 있다)을 읽는다.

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


def validation_reason(error: ValidationError) -> str:
    """입력 검증(날짜·기간·시각)의 이유만 모은다."""
    return " ".join(item["msg"].removeprefix("Value error, ") for item in error.errors())


class PlaceEditDays(BaseModel):
    # 장소 저장이 확인할 일차와 함께 저장할 여행 입력(place_edit_days)
    day_numbers: list[int] = Field(description="장소 문서가 가져야 할 일차")
    move_only_days: set[int] = Field(description="그중 이동만 하는 날(관광지를 넣을 수 없다)")
    trip_input: dict[str, Any] | None = Field(description="함께 저장할 바뀐 여행 입력. 바꾸지 않으면 None")
    clear_ai_results: bool = Field(description="동선·시간표를 지우는지(동선이 있는 직접 일정의 날짜를 바꾼 경우)")


def place_edit_days(trip: TripDocument, edit: PlaceEdit) -> PlaceEditDays:
    """장소 문서가 가져야 할 일차, 그중 이동만 하는 날, 함께 저장할 바뀐 여행 입력, 동선·시간표를 지울지.

    AI 계획은 여행 입력의 기간대로다. 직접 일정은 날짜를 정했으면 그 기간만큼, 정하지 않았으면 문서의 일차 수
    (1일~최대 일수)대로이고, AI를 쓸 때만 이동만 하는 날을 확인하므로(단계 확정) 여기서는 이동만 하는 날이 없다.
    직접 일정에서 동선이 있는데 날짜(일차 수 포함)를 바꾸면 동선의 일차·요일이 어긋나 동선·시간표를 지운다.
    """
    if trip.mode == "ai":
        # AI 계획의 날짜·일차 수를 바꾸면 이미 만든 동선 결과와 일차가 어긋난다. 입출국 시각·페이스는 여행 입력에 있다
        if edit.trip_dates is not None:
            raise HTTPException(status_code=422, detail="AI로 만든 여행은 날짜와 일차 수를 바꿀 수 없습니다.")
        if edit.ai_settings is not None:
            raise HTTPException(status_code=422, detail="AI 설정은 직접 만든 일정에서만 보낼 수 있습니다.")
        trip_days = TripPeriod.model_validate(trip.input).trip_days()
        return PlaceEditDays(
            day_numbers=[trip_day.day for trip_day in trip_days],
            move_only_days={trip_day.day for trip_day in trip_days if trip_day.move_only},
            trip_input=None,
            clear_ai_results=False,
        )

    manual = ManualTripInput.model_validate(trip.input)
    updates: dict[str, Any] = {}
    if edit.trip_dates is not None:
        updates.update(edit.trip_dates.model_dump())
    if edit.ai_settings is not None:
        updates["ai_settings"] = edit.ai_settings
    clear_ai_results = trip.routes is not None and edit.trip_dates is not None and (
        (edit.trip_dates.entry_date, edit.trip_dates.departure_date) != (manual.entry_date, manual.departure_date)
    )

    trip_input = None
    if updates:
        try:
            manual = ManualTripInput.model_validate({**manual.model_dump(), **updates})
        except ValidationError as error:
            # 날짜 검증(출국일이 입국일보다 앞, 최대 기간)의 이유만 보여 준다
            raise HTTPException(status_code=422, detail=validation_reason(error)) from error
        if edit.ai_settings is not None:
            if manual.entry_date is None:
                raise HTTPException(status_code=422, detail="AI 설정을 정하기 전에 여행 날짜를 정해 주세요.")
            try:
                manual.route_planning_input()
            except ValidationError as error:
                # 입출국 시각이 기간과 맞지 않는 이유(출국이 입국보다 빠름, 모든 날이 이동만 하는 날)
                raise HTTPException(status_code=422, detail=validation_reason(error)) from error
        trip_input = manual.model_dump(mode="json")

    return PlaceEditDays(
        day_numbers=list(range(1, manual_day_count(manual, edit.result) + 1)),
        move_only_days=set(),
        trip_input=trip_input,
        clear_ai_results=clear_ai_results,
    )


def manual_day_count(manual: ManualTripInput, places: PlacesDocument) -> int:
    """직접 일정의 일차 수. 날짜를 정했으면 그 기간이고, 정하지 않았으면 장소 문서의 일차 수(1일~최대 일수, 벗어나면 422)다."""
    day_count = manual.day_count()
    if day_count is not None:
        return day_count

    day_count = len(places.days)
    if not 1 <= day_count <= MAX_TRIP_DAYS:
        raise HTTPException(
            status_code=422,
            detail=f"직접 일정은 1일부터 최대 {MAX_TRIP_DAYS}일까지 만들 수 있습니다.",
        )
    return day_count


def check_places(
    request: Request,
    edited: PlacesDocument,
    mode: Literal["ai", "manual"],
    stored: PlacesDocument | None,
    day_numbers: list[int],
    move_only_days: set[int],
) -> PlacesDocument:
    """저장할 장소 문서를 확인하고, A의 기록은 화면이 보낸 값 대신 stored(저장된 문서, 새 직접 일정은 None)의 값으로 둔다. 어긋나면 422.

    day_numbers·move_only_days는 저장할 여행의 일차와 그중 이동만 하는 날이다(place_edit_days, manual_day_count).
    모든 일차가 순서대로 한 번씩 있어야 하고, 이동만 하는 날에는 관광지가 없어야 한다.
    하루 장소 수와 장소 이름·주소, 활동의 길이는 상한을 넘을 수 없다(check_place_texts).
    같은 장소(관광지·식당·카페·바)는 여행에 한 번만 넣을 수 있다(B가 그날 관광지 정보를 장소 ID로 묶는다).
    요청 장소 번호는 그 번호로 요청한 장소에만 붙는다.
    AI 계획은 숙소·공항을 비울 수 없고(B가 쓴다), 정한 공항은 공항 목록에 있어야 한다.
    """
    if [day_places.day for day_places in edited.days] != day_numbers:
        raise HTTPException(status_code=422, detail="모든 일차의 관광지를 일차 순서대로 한 번씩 넣어 주세요.")

    crowded_days = [day_places.day for day_places in edited.days if len(day_places.places) > MAX_PLACES_PER_DAY]
    if crowded_days:
        raise HTTPException(
            status_code=422,
            detail=(
                f"하루에 장소는 {MAX_PLACES_PER_DAY}곳까지 넣을 수 있어요: "
                f"{', '.join(f'{day}일차' for day in crowded_days)}"
            ),
        )
    check_place_texts(edited, stored)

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

    # 직접 일정 만들기에는 A의 기록과 요청 장소가 없다
    ai_notes = stored.ai_notes if stored else None
    requested_place_ids = (
        {requested.request_id: requested.place_id for requested in ai_notes.requested_places} if ai_notes else {}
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

    if mode == "ai" and None in (edited.hotel, edited.arrival_airport, edited.departure_airport):
        raise HTTPException(status_code=422, detail="AI로 만든 여행은 숙소와 입국·출국 공항을 비울 수 없습니다.")

    airports = [airport for airport in (edited.arrival_airport, edited.departure_airport) if airport is not None]
    if airports:
        airport_place_ids = {airport.place_id for airport in request.app.state.services.airports.list_candidates()}
        unknown_airports = sorted({
            airport.place_name for airport in airports if airport.place_id not in airport_place_ids
        })
        if unknown_airports:
            raise HTTPException(status_code=422, detail=f"공항 목록에 없는 공항입니다: {', '.join(unknown_airports)}")

    return edited.model_copy(update={"ai_notes": ai_notes})


def check_place_texts(edited: PlacesDocument, stored: PlacesDocument | None) -> None:
    """AI에게 보내는 글의 길이를 확인한다(장소 이름·주소·도시, 활동). 넘으면 422.

    장소 이름·주소·도시는 화면에서 적는 글이 아니라 평소에는 걸리지 않는다.
    AI가 쓴 활동은 상한보다 길 수 있어, 저장된 글 그대로면 두고 새로 적거나 고친 활동만 본다.
    """
    places = [place for day_places in edited.days for place in day_places.places]
    anchors = [anchor for anchor in (edited.hotel, edited.arrival_airport, edited.departure_airport) if anchor is not None]
    names = [place.place_name for place in [*places, *anchors]] + [place.city for place in places if place.city]
    if (
        any(len(name) > MAX_PLACE_NAME_LENGTH for name in names)
        or any(len(place.address) > MAX_PLACE_ADDRESS_LENGTH for place in [*places, *anchors])
    ):
        raise HTTPException(status_code=422, detail="이름이나 주소가 너무 긴 장소가 있어요.")

    stored_activities = (
        {place.planned_activity for day_places in stored.days for place in day_places.places} if stored else set()
    )
    long_activity_places = [
        place.place_name
        for place in places
        if len(place.planned_activity) > MAX_ACTIVITY_LENGTH and place.planned_activity not in stored_activities
    ]
    if long_activity_places:
        raise HTTPException(
            status_code=422,
            detail=f"할 일은 {MAX_ACTIVITY_LENGTH}자까지 적을 수 있어요: {', '.join(long_activity_places)}",
        )


def can_eat_during(
    opening_intervals: list[tuple[int, int]],
    trip_day: TripDay,
    meal_type: MealType,
    meal_minutes: int,
    end_is_strict: bool,
) -> bool:
    """그날 이 끼니를 식당이 영업하는 동안 먹을 수 있는지. 식사는 시작 허용 시간대 안, 활동 시작 뒤에 시작하고
    식사 내내 영업해야 하며, 출국일은 마감 전에 끝나야 한다(동선 응답 검증과 같은 조건). 시각은 여행 날짜 0시 기준 분이다."""
    def minutes(value) -> int:
        return value.hour * 60 + value.minute

    window_start, window_end = MEAL_START_WINDOWS[meal_type]
    earliest = max(minutes(window_start), minutes(trip_day.start_at))
    latest = minutes(window_end)
    if end_is_strict:
        latest = min(latest, minutes(trip_day.end_by) - meal_minutes)
    return any(
        max(earliest, opened) <= min(latest, closed - meal_minutes)
        for opened, closed in opening_intervals
    )


class RouteRunProblem(BaseModel):
    # 직접 일정으로 AI 동선을 만들 수 없는 이유 하나. 화면(AI 창)은 문구를 그대로 보여 주고, 종류로 고칠 곳(날짜·숙소·공항 고르기)을 잇는다
    kind: Literal[
        "missing_dates",
        "too_many_days",
        "missing_hotel",
        "missing_arrival_airport",
        "missing_departure_airport",
        "no_places",
        "invalid_times",
        "move_only_places",
        "too_many_restaurants",
        "unfit_restaurants",
    ]
    message: str = Field(description="사용자에게 보여 줄 이유와 고칠 방법")


def unfit_restaurants(
    restaurants: RestaurantRepository,
    trip_days: list[TripDay],
    meals_by_day: dict[int, list[MealType]],
    restaurants_by_day: dict[int, list[TripPlace]],
    meal_minutes: int,
) -> list[RouteRunProblem]:
    """그날 끼니 시간에 넣을 수 없는 고른 식당을 모은다.

    DB 식당은 그날 영업시간으로 보고(쉬는 날, 그날 끼니 시간에 영업하지 않음), 두 곳이 같은 끼니에만 맞아 나눠 넣을 수
    없는 경우도 막는다. 영업시간을 모르는 식당(지도에서 고른 식당 등)은 어느 끼니에나 넣을 수 있다고 본다.
    """
    meal_labels = {"lunch": "점심", "dinner": "저녁"}
    restaurant_ids = sorted({
        place.restaurant_id for places in restaurants_by_day.values() for place in places if place.restaurant_id
    })
    # 고른 DB 식당이 없으면 영업시간을 볼 식당이 없어 DB를 읽지 않는다(AI 계획은 식당 없이 확정하는 일이 많다)
    if not restaurant_ids:
        return []
    rows_by_id = {row["restaurant_id"]: row for row in restaurants.fetch_restaurants(restaurant_ids)}
    trip_day_by_number = {trip_day.day: trip_day for trip_day in trip_days}

    def problem(message: str) -> RouteRunProblem:
        return RouteRunProblem(kind="unfit_restaurants", message=message)

    unfit = []
    for day, places in restaurants_by_day.items():
        db_rows = [rows_by_id[place.restaurant_id] for place in places if place.restaurant_id in rows_by_id]
        if not db_rows:
            continue
        trip_day = trip_day_by_number[day]
        details_by_id = load_restaurant_details(restaurants, db_rows, trip_day.travel_date)

        fits = []
        for place in places:
            details = details_by_id.get(place.restaurant_id) if place.restaurant_id else None
            intervals = details.opening_intervals if details else None
            if intervals is None:
                fits.append(set(meals_by_day[day]))
                continue
            fit = {
                meal_type
                for meal_type in meals_by_day[day]
                if can_eat_during(intervals, trip_day, meal_type, meal_minutes, day == len(trip_days))
            }
            fits.append(fit)
            if not fit:
                reason = "그날 쉬는 식당이 있어요" if not intervals else "그날 끼니 시간에 영업하지 않는 식당이 있어요"
                unfit.append(problem(f"{reason}: {day}일차 {place.place_name}. 다른 날로 옮겨 주세요."))

        # 식당마다 넣을 끼니가 있어도, 두 곳이 같은 끼니에만 맞으면 나눠 넣을 수 없다
        if all(fits) and not any(
            all(meal_type in fit for meal_type, fit in zip(order, fits))
            for order in permutations(meals_by_day[day], len(places))
        ):
            unfit.append(problem(
                f"둘 다 {meal_labels[next(iter(fits[0]))]}에만 갈 수 있는 식당이 있어요: "
                f"{day}일차 {'·'.join(place.place_name for place in places)}. 한 곳을 다른 날로 옮겨 주세요."
            ))

    return unfit


def manual_route_problems(
    trip: TripDocument,
    ai_settings: ManualAiSettings | None,
    restaurants: RestaurantRepository,
    ai_max_trip_days: int,
) -> list[RouteRunProblem]:
    """직접 일정을 이 AI 설정으로 AI 동선을 만들 수 없는 이유를 모두 모은다(없으면 빈 목록).

    날짜·숙소·공항을 정하고 장소(관광지·식당·카페·바)를 한 곳 이상 모아야 한다. 일차 수는 AI 최대 일수를 넘지 않아야 한다
    (날짜를 정하기 전에도 미리 알 수 있게 장소 문서의 일차 수로 본다). 입출국 시각이 기간과 맞아야 하며,
    입출국 시각 때문에 이동만 하는 날에는 장소가 없어야 한다.
    그날 끼니 수보다 식당(끼니로 고정한다)이 많지 않아야 한다. 카페·바는 끼니로 세지 않고, 끼니 수는 동선 단계와 같은 규칙이다
    (출국일은 마감 전에 식사를 끝낼 수 있는 끼니만). 고른 식당은 그날 끼니 시간에 넣을 수 있어야 한다.
    AI 설정이 없으면(AI 창에서 시각을 아직 고르지 않음) 시각과 상관없는 날짜·일차 수·숙소·공항·장소만 본다.
    날짜가 없거나 시각이 기간과 맞지 않으면 일차를 정할 수 없어 그 뒤 조건은 보지 않는다.
    """
    manual = ManualTripInput.model_validate(trip.input)
    places = STAGE_OUTPUT_ADAPTERS["places"].validate_python(trip.places)
    day_count = len(places.days)
    problems = [
        RouteRunProblem(kind=kind, message=message)
        for kind, blocked, message in (
            ("missing_dates", manual.entry_date is None, "여행 날짜를 아직 정하지 않았어요."),
            (
                "too_many_days",
                day_count > ai_max_trip_days,
                f"AI 동선은 최대 {ai_max_trip_days}일까지인데 지금 일정은 {day_count}일이에요.",
            ),
            ("missing_hotel", places.hotel is None, "숙소를 아직 정하지 않았어요."),
            ("missing_arrival_airport", places.arrival_airport is None, "입국 공항을 아직 정하지 않았어요."),
            ("missing_departure_airport", places.departure_airport is None, "출국 공항을 아직 정하지 않았어요."),
        )
        if blocked
    ]
    if not any(day_places.places for day_places in places.days):
        problems.append(RouteRunProblem(kind="no_places", message="모아 둔 장소가 없어요. 가고 싶은 관광지를 먼저 넣어 주세요."))
    if manual.entry_date is None or ai_settings is None:
        return problems
    try:
        planning = manual.model_copy(update={"ai_settings": ai_settings}).route_planning_input()
        trip_days = planning.trip_days()
    except ValidationError as error:
        return [*problems, RouteRunProblem(kind="invalid_times", message=validation_reason(error))]

    last_day = len(trip_days)
    places_by_day = {day_places.day: day_places.places for day_places in places.days}
    for trip_day in trip_days:
        day = trip_day.day
        if trip_day.move_only and places_by_day[day]:
            route = "공항에서 숙소로" if day == 1 else "숙소에서 공항으로"
            problems.append(RouteRunProblem(
                kind="move_only_places",
                message=(
                    f"{time_cause(planning, day, last_day)}{day}일차는 {route} 이동만 해요. "
                    f"{day}일차 장소 {len(places_by_day[day])}곳을 다른 날로 옮겨 주세요."
                ),
            ))

    return [*problems, *restaurant_problems(planning, trip_days, places_by_day, restaurants)]


def time_cause(planning: RoutePlanningInput, day: int, last_day: int) -> str:
    """안내 문구 앞머리: 첫날은 입국 시각, 마지막 날은 출국 시각 때문에 활동 시간이 줄어든다(당일 여행은 둘 다라 적지 않는다)."""
    if last_day == 1:
        return ""
    if day == 1:
        return f"{planning.entry_time:%H:%M}에 입국하면 "
    if day == last_day:
        return f"{planning.departure_time:%H:%M}에 출국하면 "
    return ""


def restaurant_problems(
    planning: RoutePlanningInput,
    trip_days: list[TripDay],
    places_by_day: dict[int, list[TripPlace]],
    restaurants: RestaurantRepository,
) -> list[RouteRunProblem]:
    """장소 문서에 고른 식당(끼니로 고정한다)을 그날 끼니에 넣을 수 없는 이유. 직접 일정과 AI 계획이 함께 쓴다.

    그날 끼니 수보다 식당이 많지 않아야 한다. 카페·바는 끼니로 세지 않고, 끼니 수는 동선 단계와 같은 규칙이다
    (출국일은 마감 전에 식사를 끝낼 수 있는 끼니만). 고른 식당은 그날 끼니 시간에 넣을 수 있어야 한다. 이동만 하는 날은 보지 않는다.
    """
    last_day = len(trip_days)
    meal_minutes = MEAL_MINUTES[planning.pace]
    meal_texts = {("lunch", "dinner"): "점심·저녁만", ("lunch",): "점심만", ("dinner",): "저녁만"}
    meals_by_day: dict[int, list[MealType]] = {}
    restaurants_by_day: dict[int, list[TripPlace]] = {}
    problems = []
    for trip_day in trip_days:
        if trip_day.move_only:
            continue
        day = trip_day.day
        meals = required_meals(trip_day.start_at, trip_day.end_by, day == last_day, meal_minutes)
        chosen = [place for place in places_by_day[day] if place.kind == "restaurant"]
        if len(chosen) <= len(meals):
            meals_by_day[day] = meals
            restaurants_by_day[day] = chosen
            continue
        if meals:
            fix = (
                f"{day}일차는 {meal_texts[tuple(meals)]} 먹어요. "
                f"{day}일차 식당 {len(chosen)}곳 중 {len(chosen) - len(meals)}곳을 빼 주세요."
            )
        else:
            fix = f"{day}일차는 식사를 넣을 시간이 없어요. {day}일차 식당 {len(chosen)}곳을 다른 날로 옮겨 주세요."
        problems.append(RouteRunProblem(
            kind="too_many_restaurants",
            message=f"{time_cause(planning, day, last_day)}{fix} 카페·바는 세지 않아요.",
        ))

    return [*problems, *unfit_restaurants(restaurants, trip_days, meals_by_day, restaurants_by_day, meal_minutes)]


def check_manual_route_run(trip: TripDocument, restaurants: RestaurantRepository, ai_max_trip_days: int) -> None:
    """직접 일정으로 AI 동선을 만들 수 있는지 확인한다(단계 확정).
    AI 설정이 없거나 만들 수 없는 이유(manual_route_problems)가 있으면 이유를 모두 이어 422."""
    manual = ManualTripInput.model_validate(trip.input)
    if manual.ai_settings is None:
        raise HTTPException(status_code=422, detail="AI로 동선을 만들려면 입출국 시각과 페이스를 정해 주세요.")

    problems = manual_route_problems(trip, manual.ai_settings, restaurants, ai_max_trip_days)
    if problems:
        raise HTTPException(status_code=422, detail=" ".join(problem.message for problem in problems))


def check_ai_route_run(trip: TripDocument, restaurants: RestaurantRepository) -> None:
    """AI 계획의 장소로 동선을 만들 수 있는지 확인한다(단계 확정). 일차와 끼니는 여행 입력의 기간·시각·페이스로 정하고,
    장소에 고른 식당을 그날 끼니에 넣을 수 없으면 이유(restaurant_problems)를 모두 이어 422."""
    planning = RoutePlanningInput.model_validate(trip.input)
    places = STAGE_OUTPUT_ADAPTERS["places"].validate_python(trip.places)
    places_by_day = {day_places.day: day_places.places for day_places in places.days}
    problems = restaurant_problems(planning, planning.trip_days(), places_by_day, restaurants)
    if problems:
        raise HTTPException(status_code=422, detail=" ".join(problem.message for problem in problems))


def resolve_confirm_days(trip: TripDocument, stage: RunStage, days: list[int] | None) -> list[int] | None:
    """확정할 때 고른 일차를 확인하고 중복 없이 정렬한다. 고르지 않으면 모든 일차(None)다."""
    if days is None:
        return None

    # 처음 실행하는 단계에서 일부 날짜만 계산하면 나머지 날의 결과가 비어 버린다
    if getattr(trip, stage) is None:
        raise HTTPException(status_code=422, detail="처음 실행하는 단계는 날짜를 고를 수 없습니다.")

    trip_days = {trip_day.day for trip_day in route_planning_input(trip).trip_days()}
    unknown_days = sorted(set(days) - trip_days)
    if unknown_days:
        raise HTTPException(
            status_code=422,
            detail=f"여행 일차가 아닌 날짜가 있습니다: {', '.join(map(str, unknown_days))}",
        )

    return sorted(set(days))


def ai_charge(request: Request, user: AuthUser) -> AiCharge | None:
    """AI 실행에 쓸 사용권(계정과 오늘 날짜). 제한 없는 계정(마스터)은 세지 않아 None이다."""
    if user.id in request.app.state.unlimited_ai_users:
        return None
    return AiCharge(owner_id=user.id, today=korea_today())


def failed_stage_days(trip: TripDocument, stage: RunStage) -> set[int]:
    """날짜별로 만드는 단계(동선·시간표) 결과에서 실패한 날. 결과가 없으면 비어 있다."""
    result = getattr(trip, stage)
    if result is None:
        return set()
    key = "failed_route_days" if stage == "routes" else "failed_schedule_days"
    return {failure["day"] for failure in result[key]}


def missed_schedule_days(trip: TripDocument) -> set[int]:
    """동선이 실패해 시간표를 만들지 못한 날. 시간표 결과가 있는 문서에만 쓴다.

    시간표를 처음 만들 때 동선이 있는 날은 모두 만들고 예전 시간표는 동선이 실패한 날만 지우므로,
    시간표도 실패 기록도 없는 날은 동선이 실패했던 날뿐이다.
    """
    days = {daily_input["day"] for daily_input in trip.routes["daily_route_inputs"]}
    return days - {route["day"] for route in trip.schedule["daily_routes"]} - failed_stage_days(trip, "schedule")


def submit_run(
    request: Request,
    trip: TripDocument,
    stage: RunStage,
    days: list[int] | None,
    user: AuthUser,
) -> TripWithRun:
    """화면이 본 문서 revision으로 실행을 만들고 백그라운드 실행을 시작한다. 실행 결과는 기다리지 않는다.

    실행을 만들 때 사용권 1회를 쓰고, 남은 횟수가 없으면 실행을 만들지 않는다(429).
    실패한 날만 다시 만드는 실행은 오늘 무료 횟수가 남아 있으면 사용권 대신 무료 1번을 쓴다.
    동선이 실패해 시간표를 만들지 못한 날만 만드는 실행은 사용권도 무료 횟수도 쓰지 않는다
    (시간표를 처음 만들 때 이미 1회를 썼고, 한 번 만들면 시간표가 생겨 되풀이할 수 없다).
    """
    state = request.app.state
    charge = ai_charge(request, user)
    failed_days_only = False
    # 날짜를 고르지 않은 실행(장소 계획, 처음 만드는 동선·시간표)은 모든 날을 만들어 늘 사용권을 쓴다
    if days is not None:
        missed_days = missed_schedule_days(trip) if stage == "schedule" else set()
        if missed_days.issuperset(days):
            charge = None
        failed_days_only = (failed_stage_days(trip, stage) | missed_days).issuperset(days)

    try:
        run = state.trips.create_run(trip.id, stage, days, trip.revision, charge, failed_days_only)
    except NoAiCredits as error:
        raise HTTPException(status_code=429, detail=NO_AI_CREDITS_ERROR) from error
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
def create_trip(trip_input: TravelPlanningInput, user: CurrentUser, request: Request) -> TripWithRun:
    """입력을 검증하고 문서와 첫 실행(A 장소 계획)을 만든 뒤 백그라운드 실행을 시작한다. 실행 결과는 기다리지 않는다.

    AI 최대 일수를 넘는 기간은 받지 않는다(422). AI 사용권 1회를 쓰고, 남은 횟수가 없으면 여행을 만들지 않는다(429).
    """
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

    return TripWithRun(trip=trip, run=run)


class ManualTripCreate(BaseModel):
    # 직접 일정 만들기 요청: 화면의 초안(처음 저장하기 전의 직접 일정)을 그대로 받는다. AI 설정은 여행을 만든 뒤 AI 창에서 정한다
    prefecture: Prefecture = Field(description="여행 지역(도도부현)")
    entry_date: date | None = Field(default=None, description="입국일. 정하지 않았으면 None")
    departure_date: date | None = Field(default=None, description="출국일. 입국일과 함께 정한다")
    places: PlacesDocument = Field(description="초안의 장소 문서(일차별 장소, 숙소, 공항)")


@router.post("/trips/manual", status_code=201)
def create_manual_trip(draft: ManualTripCreate, user: CurrentUser, request: Request) -> TripWithRun:
    """직접 일정 만들기: 초안을 처음 저장할 때 그 내용으로 여행을 만든다. 실행은 만들지 않는다.

    날짜를 정했으면 그 기간, 정하지 않았으면 장소 문서의 일차 수(1일~최대 일수)대로 장소를 저장과 같은 규칙으로 확인한다(422).
    """
    try:
        manual = ManualTripInput(prefecture=draft.prefecture, entry_date=draft.entry_date, departure_date=draft.departure_date)
    except ValidationError as error:
        # 날짜가 맞지 않는 이유(입국일만 정함, 출국일이 앞, 최대 기간)만 보여 준다
        raise HTTPException(status_code=422, detail=validation_reason(error)) from error

    day_numbers = list(range(1, manual_day_count(manual, draft.places) + 1))
    places = check_places(request, draft.places, "manual", None, day_numbers, set())
    trip = request.app.state.trips.create_manual_trip(
        manual.model_dump(mode="json"),
        STAGE_OUTPUT_ADAPTERS["places"].dump_python(places, mode="json"),
        user.id,
    )

    return TripWithRun(trip=trip, run=None)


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
        trips=[TripWithRun(trip=trip, run=state.runner.fail_if_orphaned(run)) for trip, run in trips],
        total=total,
    )


@router.get("/trips/{trip_id}")
def get_trip(trip_id: UUID, user: CurrentUser, request: Request) -> TripWithRun:
    """새로고침 때 링크의 여행 ID로 문서와 최근 실행, 화면 상태를 복원한다."""
    state = request.app.state

    trip = state.trips.get_owned_trip(trip_id, user.id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")

    return TripWithRun(trip=trip, run=state.runner.fail_if_orphaned(state.trips.get_latest_run(trip_id)))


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
    """여행 화면 카드에 사진을 보여 줄 장소 ID: 장소 단계의 장소와 동선·시간표의 식사 식당. 숙소·공항은 뺀다.

    아직 만들지 않은 단계는 건너뛰고, 같은 장소는 처음 나온 순서대로 한 번만 넣는다.
    """
    place_ids = [place["place_id"] for day in (trip.places["days"] if trip.places else []) for place in day["places"]]
    meal_days = [
        *(trip.routes["assigned_daily_plans"] if trip.routes else []),
        *(trip.schedule["daily_routes"] if trip.schedule else []),
    ]
    place_ids += [
        meal["selected"]["restaurant"]["google_place_id"]
        for day in meal_days
        for meal in day["selected_meals"]
        if meal["selected"] is not None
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


class AiRouteCheck(BaseModel):
    ai_settings: ManualAiSettings | None = Field(
        description="AI 창에 넣은 입출국 시각·하루 시작 시각·페이스(아직 저장하지 않은 값). 다 고르기 전이면 null"
    )


@router.post("/trips/{trip_id}/ai-route-check")
def check_ai_route(trip_id: UUID, check: AiRouteCheck, user: CurrentUser, request: Request) -> list[RouteRunProblem]:
    """직접 일정의 AI 창: 저장한 장소와 창에 넣은 AI 설정으로 AI 동선을 만들 수 없는 이유를 미리 돌려준다(없으면 빈 목록).

    AI 설정이 null이면(창을 막 열어 시각을 고르기 전) 시각과 상관없는 이유만 돌려준다.
    아무것도 저장하지 않는다. 없는 여행은 404, AI 계획은 422다.
    """
    state = request.app.state
    trip = state.trips.get_owned_trip(trip_id, user.id)
    if trip is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")
    if trip.mode == "ai":
        raise HTTPException(status_code=422, detail="AI 설정은 직접 만든 일정에서만 확인할 수 있습니다.")
    return manual_route_problems(trip, check.ai_settings, state.services.restaurants, state.ai_max_trip_days)


@router.patch("/trips/{trip_id}")
def edit_trip(trip_id: UUID, edit: TripEdit, user: CurrentUser, request: Request) -> TripWithRun:
    """고친 단계 결과를 저장한다. 지금 단계나 그 앞 단계만 고칠 수 있다.

    고치면 문서 단계가 그 단계로 돌아가고 뒤 단계 결과는 남는다. 다시 계산하려면 고친 단계를 확정한다.
    장소는 일차·관광지·숙소·공항을 확인하고(422), A의 기록은 저장된 값을 그대로 둔다.
    직접 일정에서 날짜·AI 설정을 정하거나 바꿨으면 여행 입력도 함께 저장한다.
    동선이 있는 직접 일정의 날짜를 바꾸면 동선·시간표를 지운다.
    동선은 날짜별 방문 순서와 식사만 받아 확인한 뒤(422) 저장된 동선 결과에 합친다.
    """
    trip, run = load_trip_for_change(request, trip_id, user.id, edit.revision)

    if STAGE_ORDER.index(edit.stage) > STAGE_ORDER.index(trip.stage):
        raise HTTPException(status_code=409, detail="아직 확인할 차례가 아닌 단계는 수정할 수 없습니다.")

    trip_input = None
    clear_later_results = False
    if isinstance(edit, PlaceEdit):
        days = place_edit_days(trip, edit)
        trip_input = days.trip_input
        clear_later_results = days.clear_ai_results
        stored = STAGE_OUTPUT_ADAPTERS["places"].validate_python(trip.places)
        result = check_places(
            request, edit.result, trip.mode, stored, days.day_numbers, days.move_only_days
        )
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
        clear_later_results,
    )
    if saved is None:
        raise HTTPException(status_code=409, detail=OVERLAPPED_REQUEST_ERROR)

    return TripWithRun(trip=saved, run=run)


@router.post("/trips/{trip_id}/stages/{stage}/confirm", status_code=202)
def confirm_stage(
    trip_id: UUID,
    stage: Literal["places", "routes"],
    confirm: StageConfirm,
    user: CurrentUser,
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
    trip, run = load_trip_for_change(request, trip_id, user.id, confirm.revision)
    next_stage = NEXT_STAGE[stage]

    # 장소로 AI 동선을 만들 수 있을 때만 동선을 만든다. 직접 일정은 날짜·일차 수·숙소·공항·AI 설정까지, AI 계획은 고른 식당을 본다
    if stage == "places":
        if trip.mode == "manual":
            check_manual_route_run(trip, request.app.state.services.restaurants, request.app.state.ai_max_trip_days)
        else:
            check_ai_route_run(trip, request.app.state.services.restaurants)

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

    return submit_run(request, trip, next_stage, days, user)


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

    if latest.id != run_id or trip_status(trip, latest) != "failed":
        raise HTTPException(status_code=409, detail="다시 시도할 수 있는 실행이 아닙니다.")

    return submit_run(request, trip, latest.stage, latest.days, user)


@router.post("/trip-days")
def check_trip_days(period: TripPeriod) -> list[TripDay]:
    """입력 화면이 생성 전에 일차별 활동 가능 시간과 이동만 하는 날을 안내하는 데 쓴다."""
    return period.trip_days()
