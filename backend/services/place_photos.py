"""장소 사진: 사진 표에 없는 장소만 Google에서 받아 Storage에 올리고 표에 적는다.

Google에서는 장소마다 첫 사진을 긴 쪽 1000px 안으로 받고(사진 요청 1건), 그 사진을 줄여 작은 사진(긴 쪽 480px)을 만든다.
첫 사진 주소가 없어졌으면(404) 다음 사진으로 넘어가, 한 장소에 사진 요청을 2건까지 보낸다.
사진이 없거나 받아 본 사진이 모두 없어졌으면 '없음'으로 적어 다시 요청하지 않는다.
그 밖의 오류(네트워크·Google·Storage)는 적지 않아 다음에 다시 받는다.
같은 장소를 동시에 두 번 받지 않게 서버 안에서 장소별로 잠근다.
"""

import io
import logging
import threading
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

import requests
from PIL import Image

from backend.models.place_photos import PlacePhoto, PlacePhotoRecord, to_place_photo
from backend.repositories.place_photos import PlacePhotoRepository
from backend.services.google_places import GooglePlacesClient, PhotoNotFound
from backend.services.photo_storage import PhotoStorage

logger = logging.getLogger(__name__)

# 큰 사진(식당 정보·크게 보기 창)과 작은 사진(카드)의 긴 쪽 최대 크기(px)와 JPEG 화질
LARGE_MAX_PX = 1000
SMALL_MAX_PX = 480
JPEG_QUALITY = 80
# 한 장소에 보내는 사진 요청 수. 첫 사진 주소가 없어졌을 때 다음 사진까지 받는다
MAX_PHOTO_REQUESTS = 2
# 한 번에 받는 장소 수
FETCH_WORKERS = 6


def to_jpeg(image: Image.Image, max_px: int) -> bytes:
    # 긴 쪽을 max_px 안으로 줄여 JPEG로 만든다
    resized = image.copy()
    resized.thumbnail((max_px, max_px))
    buffer = io.BytesIO()
    resized.save(buffer, "JPEG", quality=JPEG_QUALITY, optimize=True, progressive=True)
    return buffer.getvalue()


class PlacePhotoService:
    def __init__(self, places: GooglePlacesClient, storage: PhotoStorage, repository: PlacePhotoRepository):
        self._places = places
        self._storage = storage
        self._repository = repository
        self._locks: defaultdict[str, threading.Lock] = defaultdict(threading.Lock)
        self._locks_guard = threading.Lock()

    def public_url(self, path: str) -> str:
        """사진 표에 적힌 경로의 공개 주소."""
        return self._storage.public_url(path)

    def photos_for(self, place_ids: list[str]) -> dict[str, PlacePhoto | None]:
        """장소 ID별 사진. 사진 표에 없는 장소는 Google에서 받아 저장한 뒤 돌려주고, 받지 못한 장소는 None이다."""
        # 장소가 없는 여행(빈 직접 일정 등)은 표를 읽지 않는다
        if not place_ids:
            return {}

        records = self._repository.find(place_ids)
        missing = [place_id for place_id in place_ids if place_id not in records]
        if missing:
            with ThreadPoolExecutor(max_workers=FETCH_WORKERS) as pool:
                for place_id, record in zip(missing, pool.map(self._fetch, missing)):
                    if record is not None:
                        records[place_id] = record

        return {
            place_id: to_place_photo(records[place_id].model_dump(), self.public_url) if place_id in records else None
            for place_id in place_ids
        }

    def _lock(self, place_id: str) -> threading.Lock:
        with self._locks_guard:
            return self._locks[place_id]

    def _fetch(self, place_id: str) -> PlacePhotoRecord | None:
        # 다른 요청이 같은 장소를 받는 중이면 기다렸다가, 그 요청이 저장한 행을 쓴다
        with self._lock(place_id):
            record = self._repository.find([place_id]).get(place_id)
            if record is not None:
                return record
            try:
                record = self._download(place_id)
            except requests.RequestException as error:
                logger.warning("[장소 사진] %s 받지 못함(다음에 다시 받음): %s", place_id, error)
                return None
            self._repository.save(record)
            return record

    def _download(self, place_id: str) -> PlacePhotoRecord:
        # 사진 목록(무료)의 앞 사진부터 받아 큰·작은 사진으로 올린다
        for photo in self._places.list_photos(place_id)[:MAX_PHOTO_REQUESTS]:
            logger.info("[장소 사진 요청] %s", place_id)
            try:
                content = self._places.download_photo(photo["name"], LARGE_MAX_PX)
            except PhotoNotFound:
                continue

            image = Image.open(io.BytesIO(content)).convert("RGB")
            small_path, large_path = f"{place_id}/small.jpg", f"{place_id}/large.jpg"
            self._storage.upload(large_path, to_jpeg(image, LARGE_MAX_PX))
            self._storage.upload(small_path, to_jpeg(image, SMALL_MAX_PX))
            author = (photo.get("authorAttributions") or [{}])[0]
            return PlacePhotoRecord(
                place_id=place_id,
                small_path=small_path,
                large_path=large_path,
                author_name=author.get("displayName"),
                author_uri=author.get("uri"),
                google_maps_uri=photo.get("googleMapsUri"),
            )

        # 사진이 없거나 받아 본 사진 주소가 모두 없어졌다
        return PlacePhotoRecord(place_id=place_id)
