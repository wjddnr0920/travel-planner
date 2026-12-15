"""교통 구간 캐시를 먼저 보는 교통 조회(가짜 캐시·가짜 교통 조회 사용)."""

import logging
from contextlib import contextmanager
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy.exc import OperationalError

from backend.models.schedule import TransitResult
from backend.services.cached_transit import CachedTransitProvider
from tests.fakes import FakeTransit, route_place

DEPARTURE = datetime(2027, 1, 16, 10, 0, tzinfo=ZoneInfo("Asia/Tokyo"))
ORIGIN = route_place("pid-hotel", "hotel")
DESTINATION = route_place("pid-castle")


class FakeTransitCache:
    """TransitCacheRepository 대신 쓰는 메모리 캐시. failing이면 DB 오류를 낸다."""

    def __init__(self, failing: bool = False):
        self.results: dict[tuple, TransitResult] = {}
        self.failing = failing

    def get(self, origin_place_id, destination_place_id, departure_at) -> TransitResult | None:
        if self.failing:
            raise OperationalError("select", {}, Exception("연결 끊김"))
        return self.results.get((origin_place_id, destination_place_id, departure_at))

    def save(self, origin_place_id, destination_place_id, departure_at, result) -> None:
        if self.failing:
            raise OperationalError("insert", {}, Exception("연결 끊김"))
        self.results[(origin_place_id, destination_place_id, departure_at)] = result


@contextmanager
def open_day(transit, cache):
    with CachedTransitProvider(transit, cache).open_session() as session, session.open_day() as day:
        yield day


def test_reuses_saved_result_of_same_leg_and_departure():
    transit = FakeTransit()

    with open_day(transit, FakeTransitCache()) as day:
        first = day.lookup(ORIGIN, DESTINATION, DEPARTURE)
        second = day.lookup(ORIGIN, DESTINATION, DEPARTURE)
        # 다음 날 같은 시각은 다른 구간으로 보고 다시 조회한다
        day.lookup(ORIGIN, DESTINATION, DEPARTURE + timedelta(days=1))

    assert second == first
    assert [departure_at for _, _, departure_at in transit.calls] == [DEPARTURE, DEPARTURE + timedelta(days=1)]


def test_does_not_save_estimated_result(monkeypatch):
    # 직선거리 추정은 저장하지 않아 다음에 다시 조회한다
    transit, cache = FakeTransit(), FakeTransitCache()
    lookup = transit.lookup
    monkeypatch.setattr(
        transit, "lookup", lambda *args: lookup(*args).model_copy(update={"is_estimated": True}),
    )

    with open_day(transit, cache) as day:
        day.lookup(ORIGIN, DESTINATION, DEPARTURE)
        day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    assert cache.results == {}
    assert len(transit.calls) == 2


def test_lookup_continues_when_cache_fails(caplog):
    transit = FakeTransit()

    with caplog.at_level(logging.WARNING, logger="backend.services.cached_transit"):
        with open_day(transit, FakeTransitCache(failing=True)) as day:
            result = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    # 캐시를 읽지도 저장하지도 못해도 조회 결과는 그대로 돌려준다
    assert result.arrival_at == DEPARTURE + timedelta(minutes=15)
    assert [record.getMessage() for record in caplog.records] == [
        "[교통 캐시 읽기 실패] pid-hotel → pid-castle",
        "[교통 캐시 저장 실패] pid-hotel → pid-castle",
    ]
