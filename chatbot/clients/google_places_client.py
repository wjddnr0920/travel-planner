from typing import Any, Dict, Optional
from .http import HttpClient

# Google Places API Text Search 엔드포인트
PLACES_SEARCH_TEXT_URL = "https://places.googleapis.com/v1/places:searchText"

class GooglePlacesClient:
    """
    'Google Places API' 호출만 담당하는 클라이언트.

    이 파일은 LangChain을 몰라야 한다.
    즉, Tool/Agent/Graph 로직과 결합하지 않고
    "순수하게 API 요청/응답만" 처리한다.
    """

    def __init__(self, api_key: str, http: HttpClient, default_field_mask: str):
        # API 키
        self.api_key = api_key
        # 공통 HTTP 래퍼
        self.http = http
        # 기본 FieldMask
        self.default_field_mask = default_field_mask

    def search_text(
        self,
        text_query: str,
        field_mask: Optional[str] = None,
        timeout_sec: Optional[int] = None,
    ) -> Dict[str, Any]:
        """
        Places Text Search 호출.

        Args:
          text_query: 사용자가 검색할 문자열 (예: "난바역 근처 호텔")
          field_mask: 응답에서 받고 싶은 필드 목록 (옵션)
          timeout_sec: 요청 타임아웃 (옵션)

        Returns:
          Places API의 raw JSON 응답(dict)
        """

        # Google Places API는 헤더에:
        # - X-Goog-Api-Key: API 키
        # - X-Goog-FieldMask: 응답 필드 제한
        # 필요
        headers = {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": self.api_key,
            "X-Goog-FieldMask": field_mask or self.default_field_mask,
        }

        # 요청 body
        body = {"textQuery": text_query, "languageCode": "ko"}

        # 공통 HttpClient로 POST 요청
        return self.http.post_json(
            PLACES_SEARCH_TEXT_URL,
            headers=headers,
            json_body=body,
            timeout_sec=timeout_sec,
        )