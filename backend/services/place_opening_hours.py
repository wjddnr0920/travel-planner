"""장소 영업시간: 모든 여행이 함께 쓰는 표를 먼저 보고, 표에 없는 곳만 Google에서 조회해 적는다.

우리 DB에 없는 곳(관광지, 지도·검색으로 고른 식당·카페·바)의 정규 영업시간이다. 장소마다 유료 조회가 1건씩 나가
조회한 값을 정해진 기간 동안 다시 쓴다. 영업시간이 없는 곳(거리·동네 등)도 빈 값으로 적어 다시 묻지 않는다.
조회에 실패한 곳은 적지 않아 다음에 다시 조회한다.
"""

import logging
from concurrent.futures import ThreadPoolExecutor

import requests

from backend.repositories.place_opening_hours import PlaceOpeningHoursRepository
from backend.services.google_places import GooglePlacesClient

logger = logging.getLogger(__name__)

# 한꺼번에 조회하는 장소 수
LOOKUP_WORKERS = 8


class PlaceOpeningHoursService:
    def __init__(self, places: GooglePlacesClient, repository: PlaceOpeningHoursRepository):
        self._places = places
        self._repository = repository

    def stored(self, place_ids: list[str]) -> dict[str, dict]:
        """장소 ID별로 표에 있는 영업시간 원본(regularOpeningHours). Google에 묻지 않고, 표에 없는 장소는 빠진다."""
        # 볼 장소가 없으면 표를 읽지 않는다
        return self._repository.find(place_ids) if place_ids else {}

    def look_up(self, place_ids: list[str]) -> dict[str, dict | None]:
        """장소 ID별 영업시간 원본. 표에 없는 장소는 Google에서 조회해 표에 적고, 조회하지 못한 장소는 None이다."""
        stored = self.stored(place_ids)
        missing = [place_id for place_id in place_ids if place_id not in stored]
        if not missing:
            return stored

        with ThreadPoolExecutor(max_workers=LOOKUP_WORKERS) as pool:
            fetched = dict(zip(missing, pool.map(self._fetch, missing), strict=True))
        self._repository.save({place_id: hours for place_id, hours in fetched.items() if hours is not None})
        return stored | fetched

    def _fetch(self, place_id: str) -> dict | None:
        try:
            return self._places.get_regular_opening_hours(place_id)
        except requests.RequestException:
            logger.exception("[영업시간 조회 실패] %s", place_id)
            return None
