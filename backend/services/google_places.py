"""Google Places API(New) 호출.

- 장소 검색(Text Search): 검색어로 장소 하나의 Place ID·이름·좌표·주소를 조회
- 장소 상세(Place Details): 정규 영업시간(regularOpeningHours) 조회
"""

import threading

import requests

PLACES_TEXT_SEARCH_URL = "https://places.googleapis.com/v1/places:searchText"
PLACE_DETAILS_URL = "https://places.googleapis.com/v1/places/{place_id}"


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
        response = self._session().post(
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
        response = self._session().get(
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
