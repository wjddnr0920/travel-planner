"""교통 구간 캐시를 먼저 보는 교통 조회.

출발·도착 장소와 요청 출발 일시가 같은 구간의 실제 조회 결과가 캐시에 있으면 Browser Use를 부르지 않고 그 결과를 쓴다.
없으면 조회하고, 실제 조회 결과만 저장한다. 소요 시간 fallback과 직선거리 추정은 저장하지 않아 다음 실행에서 다시 조회한다.
캐시는 비용을 줄이는 장치이므로 캐시 DB 오류가 나도 경고만 남기고 조회를 계속한다.
"""

import logging
from datetime import datetime

from sqlalchemy.exc import SQLAlchemyError

from backend.models.routes import RoutePlace
from backend.models.schedule import TransitResult
from backend.repositories.transit_cache import TransitCacheRepository
from backend.services.transit import BrowserUseTransitProvider

logger = logging.getLogger(__name__)


class CachedTransitProvider:
    def __init__(self, provider: BrowserUseTransitProvider, cache: TransitCacheRepository):
        self._provider = provider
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

        result = self._provider.lookup(origin, destination, departure_at)

        # 추정값은 저장하지 않는다
        if not result.is_estimated:
            try:
                self._cache.save(origin.place_id, destination.place_id, departure_at, result)
            except SQLAlchemyError:
                logger.warning(
                    "[교통 캐시 저장 실패] %s → %s", origin.place_name, destination.place_name, exc_info=True,
                )

        return result
