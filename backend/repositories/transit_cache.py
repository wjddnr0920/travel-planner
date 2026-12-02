"""교통 구간 캐시 저장·조회(transit_cache).

출발·도착 장소와 요청 출발 일시가 같은 구간의 실제 교통 조회 결과를 여행 사이에서도 다시 쓴다.
저장한 지 정해진 기간이 지난 결과는 읽지 않고, 다시 조회해 저장하면 같은 키의 행을 덮어쓴다.
"""

from datetime import datetime

from sqlalchemy import Engine, text

from backend.models.schedule import TransitResult
from backend.rules import TRANSIT_CACHE_DAYS


class TransitCacheRepository:
    def __init__(self, engine: Engine):
        self._engine = engine

    def get(
        self,
        origin_place_id: str,
        destination_place_id: str,
        departure_at: datetime,
    ) -> TransitResult | None:
        """저장한 지 기간이 지나지 않은 결과를 찾는다."""
        with self._engine.connect() as conn:
            result = conn.execute(
                text(
                    """
                    select result
                    from public.transit_cache
                    where origin_place_id = :origin_place_id
                      and destination_place_id = :destination_place_id
                      and departure_at = :departure_at
                      and created_at > now() - make_interval(days => :cache_days)
                    """
                ),
                {
                    "origin_place_id": origin_place_id,
                    "destination_place_id": destination_place_id,
                    "departure_at": departure_at,
                    "cache_days": TRANSIT_CACHE_DAYS,
                },
            ).scalar_one_or_none()

        return TransitResult.model_validate(result) if result else None

    def save(
        self,
        origin_place_id: str,
        destination_place_id: str,
        departure_at: datetime,
        result: TransitResult,
    ) -> None:
        """결과를 저장한다. 같은 키가 있으면(기간이 지나 다시 조회한 경우) 결과와 저장 시각을 덮어쓴다."""
        with self._engine.begin() as conn:
            conn.execute(
                text(
                    """
                    insert into public.transit_cache (origin_place_id, destination_place_id, departure_at, result)
                    values (:origin_place_id, :destination_place_id, :departure_at, cast(:result as jsonb))
                    on conflict (origin_place_id, destination_place_id, departure_at)
                    do update set result = excluded.result, created_at = now()
                    """
                ),
                {
                    "origin_place_id": origin_place_id,
                    "destination_place_id": destination_place_id,
                    "departure_at": departure_at,
                    "result": result.model_dump_json(),
                },
            )
