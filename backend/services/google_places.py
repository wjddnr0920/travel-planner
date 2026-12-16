"""Google Places API(New) 호출.

- 장소 검색(Text Search): 검색어로 장소 하나의 Place ID·이름·좌표·주소를 조회
- 장소 상세(Place Details): 정규 영업시간(regularOpeningHours), 사진 목록(photos) 조회
- 장소 사진(Place Photos): 사진 한 장 내려받기

장소 검색과 영업시간은 실패하면 장소 계획이나 그날 동선 전체가 실패하므로, 연결이 끊기면 다시 보낸다.
"""

import threading

import requests

from backend.services.connection_retry import retry_on_disconnect

PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"
PLACE_DETAILS_URL = "https://places.googleapis.com/v1/places/{place_id}"
PLACE_PHOTO_MEDIA_URL = "https://places.googleapis.com/v1/{photo_name}/media"


class PhotoNotFound(Exception):
    """사진 이름이 만료됐거나 사진 주소가 없어진 경우(404). 다음 사진으로 넘어간다."""


class GooglePlacesClient:
    def __init__(self, api_key: str | None):
        if not api_key:
            raise RuntimeError("GOOGLE_MAPS_API_KEY 환경 변수가 설정되지 않았습니다.")

        self._api_key = api_key
        # 노드가 병렬로 호출하므로 스레드마다 세션을 따로 둔다
        self._local = threading.local()

    def _session(self) -> requests.Session:
        session = getattr(self._local, "session", None)
        if session is None:
            session = requests.Session()
            self._local.session = session
        return session

    def search_place(self, search_name: str) -> dict | None:
        """검색어로 장소 하나를 찾는다. 검색 결과가 없으면 None."""
        response = retry_on_disconnect(
            "장소 검색",
            self._session().post,
            PLACES_TEXT_SEARCH_URL,
            headers={
                "Content-Type": "application/json",
                "X-Goog-Api-Key": self._api_key,
                "X-Goog-FieldMask": (
                    "places.id,"
                    "places.displayName,"
                    "places.location,"
                    "places.formattedAddress"
                ),
            },
            json={
                "textQuery": search_name,
                "pageSize": 1,
                "regionCode": "JP",
                "languageCode": "ko",
            },
            timeout=10,
        )
        response.raise_for_status()

        places = response.json().get("places", [])
        if not places:
            return None

        place = places[0]
        location = place.get("location") or {}

        place_id = place.get("id")
        place_name = (place.get("displayName") or {}).get("text")

        if not place_id or not place_name:
            raise ValueError("검색 결과에 장소명 또는 Place ID가 없습니다.")

        return {
            "place_name": place_name,
            "place_id": place_id,
            "latitude": location.get("latitude"),
            "longitude": location.get("longitude"),
            "address": place.get("formattedAddress"),
        }

    def get_regular_opening_hours(self, place_id: str) -> dict:
        """장소의 정규 영업시간(regularOpeningHours). 정보가 없으면 빈 dict."""
        response = retry_on_disconnect(
            "영업시간 조회",
            self._session().get,
            PLACE_DETAILS_URL.format(place_id=place_id),
            headers={
                "X-Goog-Api-Key": self._api_key,
                "X-Goog-FieldMask": "regularOpeningHours",
            },
            params={
                "languageCode": "ko",
            },
            timeout=30,
        )
        response.raise_for_status()

        return response.json().get("regularOpeningHours") or {}

    def list_photos(self, place_id: str) -> list[dict]:
        """장소의 사진 목록(사진 이름·작성자·Google 지도 링크). photos 항목만 받아 무료 등급이다."""
        response = self._session().get(
            PLACE_DETAILS_URL.format(place_id=place_id),
            headers={
                "X-Goog-Api-Key": self._api_key,
                "X-Goog-FieldMask": "photos",
            },
            timeout=20,
        )
        response.raise_for_status()

        return response.json().get("photos", [])

    def download_photo(self, photo_name: str, max_px: int) -> bytes:
        """사진 한 장을 긴 쪽이 max_px 안인 크기로 내려받는다(사진 요청 1건, 유료).

        사진 이름이 만료됐거나 받은 사진 주소가 없어졌으면 PhotoNotFound를 올린다.
        """
        response = self._session().get(
            PLACE_PHOTO_MEDIA_URL.format(photo_name=photo_name),
            headers={"X-Goog-Api-Key": self._api_key},
            params={"maxWidthPx": max_px, "maxHeightPx": max_px, "skipHttpRedirect": "true"},
            timeout=20,
        )
        if response.status_code == 404:
            raise PhotoNotFound(photo_name)
        response.raise_for_status()

        image = self._session().get(response.json()["photoUri"], timeout=30)
        if image.status_code == 404:
            raise PhotoNotFound(photo_name)
        image.raise_for_status()

        return image.content
