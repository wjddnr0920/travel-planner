"""교통 구간 캐시를 먼저 보는 교통 조회.

출발·도착 장소와 요청 출발 일시가 같은 구간의 실제 조회 결과가 캐시에 있으면 조회하지 않고 그 결과를 쓴다.
없으면 조회하고, 실제 조회 결과만 저장한다. 직선거리 추정은 저장하지 않아 다음 실행에서 다시 조회한다.
캐시는 비용을 줄이는 장치이므로 캐시 DB 오류가 나도 경고만 남기고 조회를 계속한다.

시간표 단계가 open_session으로 조회를 열고 닫고, 날짜마다 open_day로 그날 조회를 열고 닫는다.
"""

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime

from sqlalchemy.exc import SQLAlchemyError

from backend.models.routes import RoutePlace
from backend.models.schedule import TransitResult
from backend.repositories.transit_cache import TransitCacheRepository
from backend.services.maps_transit import MapsTransitDay, MapsTransitProvider, MapsTransitSession
from backend.services.transit import AgentTransitProvider

logger = logging.getLogger(__name__)


class CachedTransitProvider:
    def __init__(self, provider: MapsTransitProvider | AgentTransitProvider, cache: TransitCacheRepository):
        self._provider = provider
        self._cache = cache

    @contextmanager
    def open_session(self) -> Iterator["CachedTransitSession"]:
        with self._provider.open_session() as session:
            yield CachedTransitSession(session, self._cache)


class CachedTransitSession:
    def __init__(self, session: MapsTransitSession | AgentTransitProvider, cache: TransitCacheRepository):
        self._session = session
        self._cache = cache

    @contextmanager
    def open_day(self) -> Iterator["CachedTransitDay"]:
        with self._session.open_day() as day:
            yield CachedTransitDay(day, self._cache)


class CachedTransitDay:
    def __init__(self, day: MapsTransitDay | AgentTransitProvider, cache: TransitCacheRepository):
        self._day = day
        self._cache = cache

    def lookup(
        self,
        origin: RoutePlace,
        destination: RoutePlace,
        departure_at: datetime,
    ) -> TransitResult:
        try:
            cached = self._cache.get(origin.place_id, destination.place_id, departure_at)
        except SQLAlchemyError:
            logger.warning(
                "[교통 캐시 읽기 실패] %s → %s", origin.place_name, destination.place_name, exc_info=True,
            )
            cached = None

        if cached is not None:
            logger.info(
                "[교통 캐시 사용] %s → %s (%s)",
                origin.place_name,
                destination.place_name,
                departure_at.isoformat(),
            )
            return cached

        result = self._day.lookup(origin, destination, departure_at)

        # 추정값은 저장하지 않는다
        if not result.is_estimated:
            try:
                self._cache.save(origin.place_id, destination.place_id, departure_at, result)
            except SQLAlchemyError:
                logger.warning(
                    "[교통 캐시 저장 실패] %s → %s", origin.place_name, destination.place_name, exc_info=True,
                )

        return result
