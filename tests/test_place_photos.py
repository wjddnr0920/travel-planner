"""장소 사진 서비스(가짜 Google·Storage·사진 표 사용)."""

import io
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import requests
from PIL import Image

from backend.models.place_photos import PlacePhotoRecord
from backend.services.google_places import PhotoNotFound
from backend.services.place_photos import PlacePhotoService


def jpeg(width: int, height: int) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), "white").save(buffer, "JPEG")
    return buffer.getvalue()


def photo(name: str) -> dict:
    # Place Details(New)의 photos 항목에 든 사진 하나
    return {
        "name": name,
        "authorAttributions": [{"displayName": f"{name} 작성자", "uri": f"https://maps.google.com/contrib/{name}"}],
        "googleMapsUri": f"https://maps.google.com/photos/{name}",
    }


class FakePhotoPlaces:
    """사진 목록과 사진 내려받기만 흉내 낸다. missing은 없어진 사진(404), broken은 네트워크 오류가 나는 사진이다."""

    def __init__(self, photos: dict[str, list[dict]], missing=(), broken=()):
        self.photos = photos
        self.missing = set(missing)
        self.broken = set(broken)
        self.listed: list[str] = []
        self.downloads: list[str] = []

    def list_photos(self, place_id: str) -> list[dict]:
        self.listed.append(place_id)
        return self.photos.get(place_id, [])

    def download_photo(self, photo_name: str, max_px: int) -> bytes:
        self.downloads.append(photo_name)
        if photo_name in self.missing:
            raise PhotoNotFound(photo_name)
        if photo_name in self.broken:
            raise requests.ConnectionError(photo_name)
        return jpeg(1600, 1200)


class FakeStorage:
    def __init__(self):
        self.uploads: dict[str, bytes] = {}

    def upload(self, path: str, data: bytes) -> None:
        self.uploads[path] = data

    def public_url(self, path: str) -> str:
        return f"https://photos.test/{path}"


class FakePhotoRepository:
    def __init__(self, records=()):
        self.records = {record.place_id: record for record in records}
        self.finds = 0

    def find(self, place_ids: list[str]) -> dict[str, PlacePhotoRecord]:
        self.finds += 1
        return {place_id: self.records[place_id] for place_id in place_ids if place_id in self.records}

    def save(self, record: PlacePhotoRecord) -> None:
        self.records.setdefault(record.place_id, record)


def build(places: FakePhotoPlaces, repository: FakePhotoRepository | None = None):
    storage = FakeStorage()
    repository = repository or FakePhotoRepository()
    return PlacePhotoService(places, storage, repository), storage, repository


def test_stored_place_is_not_requested_again():
    stored = PlacePhotoRecord(
        place_id="p1", small_path="p1/small.jpg", large_path="p1/large.jpg", author_name="작성자",
    )
    places = FakePhotoPlaces({"p1": [photo("a")]})
    service, storage, _ = build(places, FakePhotoRepository([stored]))

    photos = service.photos_for(["p1"])

    assert photos["p1"].small_url == "https://photos.test/p1/small.jpg"
    assert photos["p1"].large_url == "https://photos.test/p1/large.jpg"
    assert places.listed == [] and places.downloads == [] and storage.uploads == {}


def test_new_place_saves_first_photo_as_large_and_small():
    places = FakePhotoPlaces({"p1": [photo("a"), photo("b")]})
    service, storage, repository = build(places)

    photos = service.photos_for(["p1"])

    # 첫 사진 한 장만 받고, 긴 쪽 1000px·480px로 줄여 올린다
    assert places.downloads == ["a"]
    sizes = {path: Image.open(io.BytesIO(data)).size for path, data in storage.uploads.items()}
    assert sizes == {"p1/large.jpg": (1000, 750), "p1/small.jpg": (480, 360)}
    assert repository.records["p1"] == PlacePhotoRecord(
        place_id="p1", small_path="p1/small.jpg", large_path="p1/large.jpg", author_name="a 작성자",
        author_uri="https://maps.google.com/contrib/a", google_maps_uri="https://maps.google.com/photos/a",
    )
    assert photos["p1"].author_name == "a 작성자"


def test_missing_first_photo_uses_next_photo():
    places = FakePhotoPlaces({"p1": [photo("a"), photo("b"), photo("c")]}, missing={"a"})
    service, _, repository = build(places)

    photos = service.photos_for(["p1"])

    assert places.downloads == ["a", "b"]
    assert repository.records["p1"].author_name == "b 작성자"
    assert photos["p1"] is not None


def test_place_without_photo_is_saved_as_none_and_not_asked_again():
    places = FakePhotoPlaces({})
    service, storage, repository = build(places)

    assert service.photos_for(["p1"]) == {"p1": None}
    assert service.photos_for(["p1"]) == {"p1": None}

    assert repository.records["p1"] == PlacePhotoRecord(place_id="p1")
    assert places.listed == ["p1"]
    assert storage.uploads == {}


def test_two_missing_photos_stop_at_two_requests_and_save_none():
    places = FakePhotoPlaces({"p1": [photo("a"), photo("b"), photo("c")]}, missing={"a", "b"})
    service, storage, repository = build(places)

    assert service.photos_for(["p1"]) == {"p1": None}

    # 한 장소에 사진 요청은 2건까지다
    assert places.downloads == ["a", "b"]
    assert repository.records["p1"] == PlacePhotoRecord(place_id="p1")
    assert storage.uploads == {}


def test_temporary_error_is_not_saved_and_tried_again_next_time():
    places = FakePhotoPlaces({"p1": [photo("a")]}, broken={"a"})
    service, _, repository = build(places)

    assert service.photos_for(["p1"]) == {"p1": None}
    assert "p1" not in repository.records

    places.broken.clear()
    photos = service.photos_for(["p1"])

    assert places.downloads == ["a", "a"]
    assert photos["p1"] is not None


def test_no_places_reads_nothing():
    places = FakePhotoPlaces({})
    service, _, repository = build(places)

    assert service.photos_for([]) == {}
    assert repository.finds == 0


def test_same_place_is_downloaded_once_when_asked_at_the_same_time():
    places = FakePhotoPlaces({"p1": [photo("a")]})
    started, release = threading.Event(), threading.Event()
    download = places.download_photo

    def slow_download(photo_name: str, max_px: int) -> bytes:
        started.set()
        release.wait(5)
        return download(photo_name, max_px)

    places.download_photo = slow_download
    service, _, repository = build(places)

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(service.photos_for, ["p1"])
        assert started.wait(5)
        second = pool.submit(service.photos_for, ["p1"])
        # 두 번째 요청도 사진 표에서 p1을 찾지 못한 뒤에 첫 번째 요청을 끝낸다(표 읽기 3번째)
        deadline = time.monotonic() + 5
        while repository.finds < 3 and time.monotonic() < deadline:
            time.sleep(0.01)
        release.set()
        results = [first.result(), second.result()]

    assert places.downloads == ["a"]
    assert all(result["p1"] is not None for result in results)
