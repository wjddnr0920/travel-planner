"""장소 영업시간 표(place_opening_hours) 읽기·쓰기.

Google에서 조회한 정규 영업시간을 모든 여행이 함께 쓴다. 조회한 지 정해진 기간이 지난 값은 읽지 않고,
다시 조회해 저장하면 같은 장소의 행을 덮어쓴다.
"""

import json

from sqlalchemy import Engine, text

from backend.rules import OPENING_HOURS_CACHE_DAYS


class PlaceOpeningHoursRepository:
    def __init__(self, engine: Engine):
        self._engine = engine

    def find(self, place_ids: list[str]) -> dict[str, dict]:
        """장소 ID별 영업시간 원본. 표에 없거나 조회한 지 기간이 지난 장소는 빠진다."""
        query = text(
            """
            select place_id, regular_hours
            from public.place_opening_hours
            where place_id = any(:place_ids)
              and fetched_at > now() - make_interval(days => :cache_days)
            """
        )
        params = {"place_ids": place_ids, "cache_days": OPENING_HOURS_CACHE_DAYS}
        with self._engine.connect() as conn:
            rows = conn.execute(query, params).mappings().all()

        return {row["place_id"]: row["regular_hours"] for row in rows}

    def save(self, hours_by_place: dict[str, dict]) -> None:
        """장소 ID별로 조회한 영업시간을 한 번에 저장한다. 이미 있는 장소는 값과 조회한 시각을 덮어쓴다."""
        # 늘 장소 ID 순서로 넣어, 같은 장소들을 동시에 저장해도 서로를 기다리다 막히지 않게 한다
        query = text(
            """
            insert into public.place_opening_hours (place_id, regular_hours)
            select key, value
            from jsonb_each(cast(:hours_by_place as jsonb))
            order by key
            on conflict (place_id)
            do update set regular_hours = excluded.regular_hours, fetched_at = now()
            """
        )
        with self._engine.begin() as conn:
            conn.execute(query, {"hours_by_place": json.dumps(hours_by_place, ensure_ascii=False)})
