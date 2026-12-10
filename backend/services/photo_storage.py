"""Supabase Storage의 장소 사진 공개 버킷(place-photos): 사진 올리기와 공개 주소.

올리기는 secret key로 하고, 화면은 공개 주소로 사진을 바로 읽는다.
"""

import threading

import requests

PHOTO_BUCKET = "place-photos"


class PhotoStorage:
    def __init__(self, supabase_url: str | None, secret_key: str | None):
        if not supabase_url or not secret_key:
            raise RuntimeError("SUPABASE_URL 또는 SUPABASE_SECRET_KEY 환경 변수가 설정되지 않았습니다.")

        self._upload_url = f"{supabase_url}/storage/v1/object/{PHOTO_BUCKET}"
        self._public_url = f"{supabase_url}/storage/v1/object/public/{PHOTO_BUCKET}"
        # secret key를 apikey와 Authorization에 함께 보내면 Storage 정책을 거치지 않고 올린다
        self._headers = {"apikey": secret_key, "Authorization": f"Bearer {secret_key}"}
        # 사진 서비스가 여러 장소를 병렬로 올리므로 스레드마다 세션을 따로 둔다
        self._local = threading.local()

    def _session(self) -> requests.Session:
        session = getattr(self._local, "session", None)
        if session is None:
            session = requests.Session()
            self._local.session = session
        return session

    def upload(self, path: str, data: bytes) -> None:
        """JPEG 사진을 버킷 안의 경로에 올린다. 같은 경로가 있으면 덮어쓴다."""
        response = self._session().post(
            f"{self._upload_url}/{path}",
            headers={**self._headers, "Content-Type": "image/jpeg", "x-upsert": "true"},
            data=data,
            timeout=30,
        )
        response.raise_for_status()

    def public_url(self, path: str) -> str:
        """버킷 안 경로의 공개 주소."""
        return f"{self._public_url}/{path}"
