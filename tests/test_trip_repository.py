"""여행 문서·실행 기록 저장소 통합 테스트(실제 DB에 쓰고 지운다).

`supabase/migrations`의 trips 마이그레이션을 적용한 뒤 `uv run pytest -m integration`으로 실행한다.
테스트가 만든 여행은 끝날 때 지우며, 실행 기록은 여행과 함께 지워진다.
"""

from uuid import uuid4

import pytest
from sqlalchemy import text

from backend.config import get_settings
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


def test_trip_document_and_run_lifecycle(repository, created_trip_ids):
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"})
    created_trip_ids.append(str(trip.id))

    assert (trip.mode, trip.stage, trip.revision, trip.input, trip.places) == ("ai", "input", 1, {"prefecture": "오사카"}, None)
    assert (run.trip_id, run.status, run.base_revision, run.started_at) == (trip.id, "queued", 1, None)

    repository.start_run(run.id)
    repository.update_run_progress(run.id, "routes", 1, 3)
    revision = repository.save_stage_result(trip.id, "places", {"day_city_plans": []})
    repository.finish_run(run.id, "succeeded", None)

    saved = repository.get_trip(trip.id)
    assert revision == 2
    assert (saved.stage, saved.revision, saved.places, saved.routes) == ("places", 2, {"day_city_plans": []}, None)
    assert saved.updated_at >= trip.updated_at

    finished = repository.get_run(trip.id, run.id)
    assert (finished.status, finished.stage, finished.done_days, finished.total_days, finished.error) == (
        "succeeded", "routes", 1, 3, None,
    )
    assert finished.started_at is not None
    assert finished.finished_at is not None
    assert repository.get_latest_run(trip.id).id == run.id


def test_unknown_trip_and_other_trips_run_are_not_found(repository, created_trip_ids):
    trip, run = repository.create_trip_with_run("ai", {"prefecture": "오사카"})
    created_trip_ids.append(str(trip.id))

    assert repository.get_trip(uuid4()) is None
    assert repository.get_latest_run(uuid4()) is None
    # 실행 ID가 맞아도 다른 여행 ID로는 찾지 않는다
    assert repository.get_run(uuid4(), run.id) is None
    assert repository.get_run(trip.id, run.id) is not None
