"""교통 구간 캐시 저장소 통합 테스트(실제 DB에 쓰고 지운다).

`supabase/migrations`의 마이그레이션을 모두 적용한 뒤 `uv run pytest -m integration`으로 실행한다.
시험용 출발 place ID로 저장한 행은 테스트가 끝날 때 지운다.
"""

from datetime import datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy import text

from backend.config import get_settings
from backend.models.schedule import TransitResult
from backend.repositories.db import create_db_engine
from backend.repositories.transit_cache import TransitCacheRepository

pytestmark = pytest.mark.integration

DEPARTURE = datetime(2027, 1, 16, 10, 0, tzinfo=ZoneInfo("Asia/Tokyo"))


@pytest.fixture(scope="module")
def engine():
    database_url = get_settings().database_url
    if not database_url:
        pytest.skip("DATABASE_URL이 없어 DB 테스트를 건너뜁니다.")
    return create_db_engine(database_url)


@pytest.fixture
def origin_place_id(engine):
    # 시험용 출발 place ID. 이 ID로 저장한 행은 끝날 때 지운다
    place_id = f"test-origin-{uuid4()}"
    yield place_id

    with engine.begin() as conn:
        conn.execute(
            text("delete from public.transit_cache where origin_place_id = :place_id"),
            {"place_id": place_id},
        )


def test_saves_reads_expires_and_overwrites(engine, origin_place_id):
    cache = TransitCacheRepository(engine)
    result = TransitResult(
        success=True,
        departure_at=DEPARTURE + timedelta(minutes=5),
        arrival_at=DEPARTURE + timedelta(minutes=40),
        route_summary="테스트 노선",
    )

    assert cache.get(origin_place_id, "test-destination", DEPARTURE) is None
    cache.save(origin_place_id, "test-destination", DEPARTURE, result)

    assert cache.get(origin_place_id, "test-destination", DEPARTURE) == result
    # 다음 날 같은 시각은 다른 구간이다
    assert cache.get(origin_place_id, "test-destination", DEPARTURE + timedelta(days=1)) is None

    # 저장한 지 기간이 지나면 읽지 않는다
    with engine.begin() as conn:
        conn.execute(
            text(
                "update public.transit_cache set created_at = now() - interval '8 days' "
                "where origin_place_id = :place_id"
            ),
            {"place_id": origin_place_id},
        )
    assert cache.get(origin_place_id, "test-destination", DEPARTURE) is None

    # 다시 조회한 결과를 저장하면 덮어쓰고 다시 읽힌다
    newer = result.model_copy(update={"route_summary": "새 노선"})
    cache.save(origin_place_id, "test-destination", DEPARTURE, newer)
    assert cache.get(origin_place_id, "test-destination", DEPARTURE) == newer
