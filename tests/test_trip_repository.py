"""여행 문서·실행 기록 저장소 통합 테스트(실제 DB에 쓰고 지운다).

`supabase/migrations`의 마이그레이션을 모두 적용한 뒤 `uv run pytest -m integration`으로 실행한다.
여행 주인은 DB에 있는 계정이어야 해서 처음 가입한 계정을 쓴다(계정이 없으면 건너뛴다).
테스트가 만든 여행은 끝날 때 지우며, 실행 기록은 여행과 함께 지워진다.
중단된 실행 처리 테스트는 DB의 대기·실행 중 실행을 모두 실패로 바꾸므로, 서버로 여행을 만드는 중에는 실행하지 않는다.
"""

from concurrent.futures import ThreadPoolExecutor
from datetime import date
from uuid import uuid4

import pytest
from sqlalchemy import text

from backend.config import get_settings
from backend.repositories.ai_credits import AiCharge, AiCreditRepository, NoAiCredits, korea_today
from backend.repositories.db import create_db_engine
from backend.repositories.trips import TripRepository

pytestmark = pytest.mark.integration


@pytest.fixture(scope="module")
def engine():
    database_url = get_settings().database_url
    if not database_url:
        pytest.skip("DATABASE_URL이 없어 DB 테스트를 건너뜁니다.")
    return create_db_engine(database_url)


@pytest.fixture
def repository(engine):
    return TripRepository(engine)


@pytest.fixture(scope="module")
def owner_id(engine):
    with engine.connect() as conn:
        owner = conn.execute(text("select id from auth.users order by created_at limit 1")).scalar_one_or_none()
    if owner is None:
        pytest.skip("가입한 계정이 없어 DB 테스트를 건너뜁니다.")
    return owner


@pytest.fixture
def credits(engine, owner_id):
    # 처음 가입한 계정의 사용권을 비우고 시험한 뒤 원래대로 돌려놓는다
    params = {"user_id": str(owner_id)}
    with engine.begin() as conn:
        saved = conn.execute(
            text("select balance, refilled_on, free_used from public.ai_credits where user_id = :user_id"), params,
        ).mappings().one_or_none()
        conn.execute(text("delete from public.ai_credits where user_id = :user_id"), params)
    yield AiCreditRepository(engine)

    with engine.begin() as conn:
        conn.execute(text("delete from public.ai_credits where user_id = :user_id"), params)
        if saved is not None:
            conn.execute(
                text(
                    "insert into public.ai_credits (user_id, balance, refilled_on, free_used) "
                    "values (:user_id, :balance, :refilled_on, :free_used)"
                ),
                {**params, **saved},
            )


@pytest.fixture
def created_trip_ids(engine):
    # 테스트가 만든 여행 ID를 모았다가 끝나면 지운다
    trip_ids: list[str] = []
    yield trip_ids

    with engine.begin() as conn:
        conn.execute(
            text("delete from public.trips where id = any(cast(:ids as uuid[]))"),
            {"ids": trip_ids},
        )


def test_trip_document_and_run_lifecycle(repository, created_trip_ids, owner_id):
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, None)
    created_trip_ids.append(str(trip.id))

    assert (trip.mode, trip.stage, trip.revision, trip.input, trip.places) == ("ai", "input", 1, {"prefecture": "오사카"}, None)
    # 첫 실행은 A(장소 계획)이고 날짜를 지정하지 않는다
    assert (run.trip_id, run.status, run.stage, run.days, run.base_revision, run.started_at) == (
        trip.id, "queued", "places", None, 1, None,
    )

    repository.start_run(run.id)
    repository.update_run_progress(run.id, 1, 3)
    assert repository.save_run_result(run, {"day_city_plans": []})

    saved = repository.get_trip(trip.id)
    assert (saved.stage, saved.revision, saved.places, saved.routes) == ("places", 2, {"day_city_plans": []}, None)
    assert saved.updated_at >= trip.updated_at

    finished = repository.get_run(trip.id, run.id)
    assert (finished.status, finished.stage, finished.done_days, finished.total_days, finished.error) == (
        "succeeded", "places", 1, 3, None,
    )
    assert finished.started_at is not None
    assert finished.finished_at is not None
    assert repository.get_latest_run(trip.id).id == run.id


def test_unknown_trip_and_other_trips_run_are_not_found(repository, created_trip_ids, owner_id):
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, None)
    created_trip_ids.append(str(trip.id))

    assert repository.get_trip(uuid4()) is None
    assert repository.get_latest_run(uuid4()) is None
    # 실행 ID가 맞아도 다른 여행 ID로는 찾지 않는다
    assert repository.get_run(uuid4(), run.id) is None
    assert repository.get_run(trip.id, run.id) is not None


def test_run_result_is_not_saved_after_document_changed(engine, repository, created_trip_ids, owner_id):
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, None)
    created_trip_ids.append(str(trip.id))

    # 실행을 만든 뒤 편집 저장 등으로 문서 revision이 바뀐 경우
    with engine.begin() as conn:
        conn.execute(
            text("update public.trips set revision = revision + 1 where id = :trip_id"),
            {"trip_id": str(trip.id)},
        )

    assert not repository.save_run_result(run, {"day_city_plans": []})
    repository.fail_run(run.id, "결과를 저장하지 않음", korea_today())

    saved = repository.get_trip(trip.id)
    assert (saved.stage, saved.revision, saved.places) == ("input", 2, None)
    failed = repository.get_run(trip.id, run.id)
    assert (failed.status, failed.error) == ("failed", "결과를 저장하지 않음")
    assert failed.finished_at is not None


def test_route_run_saves_filled_places_with_result(repository, created_trip_ids, owner_id):
    trip, place_run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, None)
    created_trip_ids.append(str(trip.id))
    repository.save_run_result(place_run, {"days": [{"day": 1, "places": []}]})

    # 동선 단계가 빈 활동을 채웠으면 장소 문서도 같은 저장에서 바꾼다
    route_run = repository.create_run(trip.id, "routes", None, 2, None)
    filled = {"days": [{"day": 1, "places": [{"planned_activity": "산책해요."}]}]}
    assert repository.save_run_result(route_run, {"daily_route_inputs": []}, filled)

    saved = repository.get_trip(trip.id)
    assert (saved.stage, saved.revision, saved.places, saved.routes) == ("routes", 3, filled, {"daily_route_inputs": []})

    # 채우지 않았으면(None) 장소 문서는 그대로다
    schedule_run = repository.create_run(trip.id, "schedule", None, 3, None)
    assert repository.save_run_result(schedule_run, {"daily_routes": []}, None)
    assert repository.get_trip(trip.id).places == filled


def test_create_run_checks_revision_and_one_active_run(repository, created_trip_ids, owner_id):
    trip, first = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, None)
    created_trip_ids.append(str(trip.id))

    # 첫 실행(A)이 대기 중이라 같은 여행에 실행을 하나 더 만들 수 없다(여행당 실행 하나 인덱스)
    assert repository.create_run(trip.id, "routes", [2], 1, None) is None

    repository.fail_run(first.id, "실패 이유", korea_today())
    # 문서 revision이 화면이 본 값과 다르면 만들지 않는다
    assert repository.create_run(trip.id, "routes", [2], 2, None) is None

    run = repository.create_run(trip.id, "routes", [2, 3], 1, None)
    assert (run.trip_id, run.status, run.stage, run.days, run.base_revision) == (trip.id, "queued", "routes", [2, 3], 1)
    assert repository.get_latest_run(trip.id).id == run.id


def test_save_edit_checks_revision_and_active_run(repository, created_trip_ids, owner_id):
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, None)
    created_trip_ids.append(str(trip.id))

    # A가 대기 중이면 편집을 저장하지 않는다
    assert repository.save_edit(trip.id, "places", {"day_city_plans": ["고침"]}, 1) is None

    repository.save_run_result(run, {"day_city_plans": []})
    # 화면이 본 revision이 문서와 다르면 저장하지 않는다
    assert repository.save_edit(trip.id, "places", {"day_city_plans": ["고침"]}, 1) is None

    saved = repository.save_edit(trip.id, "places", {"day_city_plans": ["고침"]}, 2)
    assert (saved.stage, saved.revision, saved.places) == ("places", 3, {"day_city_plans": ["고침"]})
    assert repository.get_trip(trip.id) == saved


def test_manual_trip_has_no_run_and_saves_input_with_places(repository, created_trip_ids, owner_id):
    trip = repository.create_manual_trip({"prefecture": "오사카"}, {"days": []}, owner_id)
    created_trip_ids.append(str(trip.id))

    # 직접 일정은 실행 기록 없이 장소 단계로 시작한다
    assert (trip.mode, trip.stage, trip.revision, trip.input, trip.places, trip.routes) == (
        "manual", "places", 1, {"prefecture": "오사카"}, {"days": []}, None,
    )
    assert repository.get_latest_run(trip.id) is None

    # 일차를 더하거나 빼면 여행 입력도 장소 문서와 함께 바꾸고, 주지 않으면 그대로 둔다
    saved = repository.save_edit(trip.id, "places", {"days": [1]}, 1, {"prefecture": "교토"})
    assert (saved.revision, saved.input, saved.places) == (2, {"prefecture": "교토"}, {"days": [1]})
    kept = repository.save_edit(trip.id, "places", {"days": [2]}, 2)
    assert (kept.revision, kept.input, kept.places) == (3, {"prefecture": "교토"}, {"days": [2]})


def test_save_edit_can_clear_later_results(engine, repository, created_trip_ids, owner_id):
    trip = repository.create_manual_trip({"prefecture": "오사카"}, {"days": []}, owner_id)
    created_trip_ids.append(str(trip.id))
    with engine.begin() as conn:
        conn.execute(
            text(
                "update public.trips set routes = cast(:result as jsonb), schedule = cast(:result as jsonb), "
                "stage = 'schedule' where id = :trip_id"
            ),
            {"result": '{"days": []}', "trip_id": str(trip.id)},
        )

    # 동선이 있는 직접 일정의 날짜를 바꾸면 장소·여행 입력을 저장하면서 동선·시간표를 지운다
    cleared = repository.save_edit(
        trip.id, "places", {"days": [1]}, 1, {"prefecture": "오사카", "entry_date": "2027-01-22", "departure_date": "2027-01-22"},
        clear_later_results=True,
    )
    assert (cleared.stage, cleared.revision, cleared.places, cleared.routes, cleared.schedule, cleared.input) == (
        "places", 2, {"days": [1]}, None, None, {"prefecture": "오사카", "entry_date": "2027-01-22", "departure_date": "2027-01-22"},
    )


def test_advance_stage_checks_revision_and_active_run(repository, created_trip_ids, owner_id):
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, None)
    created_trip_ids.append(str(trip.id))

    # A가 대기 중이면 단계를 넘기지 않는다
    assert repository.advance_stage(trip.id, "routes", 1) is None

    repository.save_run_result(run, {"days": []})
    # 화면이 본 revision이 문서와 다르면 넘기지 않는다
    assert repository.advance_stage(trip.id, "routes", 1) is None

    # 단계와 revision만 바뀌고 단계 결과는 그대로다
    advanced = repository.advance_stage(trip.id, "routes", 2)
    assert (advanced.stage, advanced.revision, advanced.places, advanced.routes) == ("routes", 3, {"days": []}, None)
    assert repository.get_trip(trip.id) == advanced


def test_fail_active_runs(repository, created_trip_ids, owner_id):
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, None)
    created_trip_ids.append(str(trip.id))
    repository.start_run(run.id)

    assert repository.fail_active_runs("서버가 다시 시작되어 중단되었습니다.") >= 1

    failed = repository.get_run(trip.id, run.id)
    assert (failed.status, failed.error) == ("failed", "서버가 다시 시작되어 중단되었습니다.")
    assert failed.finished_at is not None


def test_owned_trip_is_found_only_by_owner(repository, created_trip_ids, owner_id):
    trip = repository.create_manual_trip({"prefecture": "오사카"}, {"days": []}, owner_id)
    created_trip_ids.append(str(trip.id))

    assert repository.get_owned_trip(trip.id, owner_id) == trip
    assert repository.owns_trip(trip.id, owner_id)
    # 다른 계정에는 없는 여행과 똑같이 보인다
    assert repository.get_owned_trip(trip.id, uuid4()) is None
    assert not repository.owns_trip(trip.id, uuid4())
    assert not repository.owns_trip(uuid4(), owner_id)


def test_list_owned_trips_newest_first_with_latest_run(repository, created_trip_ids, owner_id):
    manual = repository.create_manual_trip({"prefecture": "오사카"}, {"days": []}, owner_id)
    created_trip_ids.append(str(manual.id))
    planned, run = repository.create_trip_with_run("ai", {"prefecture": "교토"}, owner_id, None)
    created_trip_ids.append(str(planned.id))
    # 직접 일정을 고치면 가장 최근에 고친 여행이 된다
    edited = repository.save_edit(manual.id, "places", {"days": [1]}, 1)

    trips, total = repository.list_owned_trips(owner_id, 0, 2)
    assert trips == [(edited, None), (planned, run)]
    # 전체 수는 이 계정의 모든 여행이다
    assert total >= 2
    assert repository.list_owned_trips(owner_id, 1, 1)[0] == [(planned, run)]
    assert repository.list_owned_trips(uuid4(), 0, 6) == ([], 0)


def test_delete_trip_checks_owner_and_active_run(repository, created_trip_ids, owner_id):
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, None)
    created_trip_ids.append(str(trip.id))

    # 실행이 대기 중이거나 남의 여행이면 지우지 않는다
    assert not repository.delete_trip(trip.id, owner_id)
    repository.fail_run(run.id, "실패", korea_today())
    assert not repository.delete_trip(trip.id, uuid4())

    # 실행 기록은 여행과 함께 지워진다
    assert repository.delete_trip(trip.id, owner_id)
    assert repository.get_trip(trip.id) is None
    assert repository.get_run(trip.id, run.id) is None


def test_ai_credits_use_refill_and_refund(engine, repository, credits, created_trip_ids, owner_id):
    today, tomorrow = date(2027, 1, 15), date(2027, 1, 16)

    def left(day: date) -> tuple[int, int]:
        # 그날 남은 사용권과 무료 횟수
        status = credits.status(owner_id, day)
        return status.balance, status.free_left

    # 처음 쓰면 6회로 시작해 1회를 쓴다
    assert left(today) == (6, 3)
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, AiCharge(owner_id, today))
    created_trip_ids.append(str(trip.id))
    assert (run.charged, left(today)) == (True, (5, 3))

    # 사용권을 쓴 실행이 실패로 끝나면 무료 1번을 쓰고 돌려준다. 이미 끝난 실행은 다시 돌려주지 않는다
    repository.fail_run(run.id, "실패", today)
    repository.fail_run(run.id, "실패", today)
    assert (repository.get_run(trip.id, run.id).charged, left(today)) == (False, (6, 2))

    # 남은 횟수가 없으면 실행을 만들지 않는다
    with engine.begin() as conn:
        conn.execute(text("update public.ai_credits set balance = 0 where user_id = :user_id"), {"user_id": str(owner_id)})
    with pytest.raises(NoAiCredits):
        repository.create_run(trip.id, "places", None, trip.revision, AiCharge(owner_id, today))
    assert repository.get_latest_run(trip.id).id == run.id

    # 다음 날에는 3회로 채운 뒤 쓰고, 무료 횟수도 다시 센다
    assert left(tomorrow) == (3, 3)
    second = repository.create_run(trip.id, "places", None, trip.revision, AiCharge(owner_id, tomorrow))
    assert (second.charged, left(tomorrow)) == (True, (2, 3))

    # 서버 문제로 끊긴 실행은 무료 횟수로 세지 않고 돌려준다
    failed = repository.fail_run_if_active(second.id, "실패")
    assert (failed.status, failed.charged, left(tomorrow)) == ("failed", False, (3, 3))
    assert repository.fail_run_if_active(second.id, "실패") is None
    third = repository.create_run(trip.id, "places", None, trip.revision, AiCharge(owner_id, tomorrow))
    assert left(tomorrow) == (2, 3)
    assert repository.fail_active_runs("서버가 다시 시작되어 중단되었습니다.") >= 1
    assert (repository.get_run(trip.id, third.id).status, left(tomorrow)) == ("failed", (3, 3))


def test_free_runs_are_limited_per_day(engine, repository, credits, created_trip_ids, owner_id):
    today, tomorrow = date(2027, 1, 15), date(2027, 1, 16)
    charge = AiCharge(owner_id, today)
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, charge)
    created_trip_ids.append(str(trip.id))

    def left(day: date) -> tuple[int, int]:
        status = credits.status(owner_id, day)
        return status.balance, status.free_left

    def create(charge: AiCharge, failed_days_only: bool):
        return repository.create_run(trip.id, "routes", [2], trip.revision, charge, failed_days_only)

    # 실패한 실행 돌려주기와 실패한 날만 다시 만들기를 합쳐 세 번까지다
    repository.fail_run(run.id, "실패", today)
    assert left(today) == (6, 2)
    for free_left in (1, 0):
        free = create(charge, failed_days_only=True)
        assert (free.charged, left(today)) == (False, (6, free_left))
        # 사용권을 쓰지 않은 실행이 실패하면 돌려줄 것이 없다
        repository.fail_run(free.id, "실패", today)
        assert left(today) == (6, free_left)

    # 다 쓰면 실패한 날만 다시 만들 때도 사용권을 쓰고, 실패해도 돌려주지 않는다
    paid = create(charge, failed_days_only=True)
    assert (paid.charged, left(today)) == (True, (5, 0))
    repository.fail_run(paid.id, "실패", today)
    assert (repository.get_run(trip.id, paid.id).charged, left(today)) == (True, (5, 0))

    # 어제 마지막 1회로 만든 실행이 날짜가 바뀐 뒤 실패하면 오늘 무료로 세고, 돌려받아도 하루 횟수(3회)보다 많아지지 않는다
    with engine.begin() as conn:
        conn.execute(text("update public.ai_credits set balance = 1 where user_id = :user_id"), {"user_id": str(owner_id)})
    overnight = create(charge, failed_days_only=False)
    assert left(today) == (0, 0)
    repository.fail_run(overnight.id, "실패", tomorrow)
    assert left(tomorrow) == (3, 2)

    # 무료로 만들던 실행이 서버 문제로 끊기면 무료 횟수를 되돌린다
    interrupted = create(AiCharge(owner_id, tomorrow), failed_days_only=True)
    assert (interrupted.charged, left(tomorrow)) == (False, (3, 1))
    repository.fail_run_if_active(interrupted.id, "서버 오류")
    assert left(tomorrow) == (3, 2)


def test_interrupted_schedule_run_gives_back_only_what_it_used(repository, credits, created_trip_ids, owner_id):
    today = date(2027, 1, 15)
    charge = AiCharge(owner_id, today)
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, charge)
    created_trip_ids.append(str(trip.id))
    repository.save_run_result(run, {"days": []})
    # 2일차는 동선이 실패해 시간표가 없고, 3일차는 시간표가 실패한 여행
    scheduled = repository.create_run(trip.id, "schedule", None, 2, charge)
    repository.save_run_result(scheduled, {"daily_routes": [{"day": 1}], "failed_schedule_days": [{"day": 3}]})

    def left() -> tuple[int, int]:
        status = credits.status(owner_id, today)
        return status.balance, status.free_left

    # 무료 1번을 쓴 뒤의 상태
    repository.fail_run(repository.create_run(trip.id, "schedule", [3], 3, charge, True).id, "실패", today)
    assert left() == (4, 2)

    # 2일차만 만들던 실행은 무료 횟수를 쓰지 않아 끊겨도 돌려주지 않는다
    uncounted = repository.create_run(trip.id, "schedule", [2], 3, None, True)
    assert (uncounted.charged, left()) == (False, (4, 2))
    assert repository.fail_run_if_active(uncounted.id, "서버 오류").status == "failed"
    assert left() == (4, 2)

    # 시간표가 실패한 3일차가 들어 있으면 무료 1번을 썼으므로 돌려준다
    free = repository.create_run(trip.id, "schedule", [2, 3], 3, charge, True)
    assert (free.charged, left()) == (False, (4, 1))
    repository.fail_run_if_active(free.id, "서버 오류")
    assert left() == (4, 2)


def test_free_runs_do_not_exceed_limit_when_requested_together(repository, credits, created_trip_ids, owner_id):
    charge = AiCharge(owner_id, date(2027, 1, 15))
    trips = []
    for _ in range(5):
        trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"}, owner_id, charge)
        created_trip_ids.append(str(trip.id))
        repository.fail_run_if_active(run.id, "서버 오류")
        trips.append(trip)

    # 여행 다섯 개에서 실패한 날 다시 만들기를 한꺼번에 요청한다
    with ThreadPoolExecutor(max_workers=5) as pool:
        runs = list(pool.map(lambda trip: repository.create_run(trip.id, "routes", [2], trip.revision, charge, True), trips))

    assert sorted(run.charged for run in runs) == [False, False, False, True, True]
    status = credits.status(owner_id, charge.today)
    assert (status.balance, status.free_left) == (4, 0)
