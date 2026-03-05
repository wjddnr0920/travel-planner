from typing import Any, Dict, List
from langchain.tools import tool

from chatbot.config.settings import get_settings
from chatbot.clients.http import HttpClient
from chatbot.clients.google_places_client import GooglePlacesClient
from chatbot.domain.places import PlacesTextSearchInput, PlacesTextSearchOutput, PlaceBrief


@tool(
    "google_places_text_search",
    args_schema=PlacesTextSearchInput,
)
def google_places_text_search(
    text_query: str,
    field_mask: str | None = None,
    timeout_sec: int | None = None,
) -> Dict[str, Any]:
    """
    Google Places API Text Search로 장소를 검색한다.

    - args_schema를 사용해 LLM이 어떤 파라미터를 넣어야 하는지 명확히 명시

    Args:
      text_query: 검색 문자열(예: "난바역 근처 호텔")
      field_mask: 응답 필드 제한(옵션)
      timeout_sec: 요청 타임아웃(옵션)

    Returns:
      PlacesTextSearchOutput을 dict로 직렬화한 결과
      {
        "places": [...정규화된 결과...],
        "raw": {...원본 응답...}
      }
    """

    # 1) 설정 로드: API Key, 기본 FieldMask, 기본 timeout 등을 가져온다.
    settings = get_settings()

    # 2) 공통 HTTP 클라이언트 생성
    http = HttpClient(timeout_sec=settings.GOOGLE_TIMEOUT_SEC)

    # 3) Places API Client 생성 (LangChain과 분리된 순수 API 호출 객체)
    client = GooglePlacesClient(
        api_key=settings.GOOGLE_MAPS_API_KEY,
        http=http,
        default_field_mask=settings.GOOGLE_PLACES_TEXT_FIELD_MASK,
    )

    # 4) 실제 API 호출: raw 응답(dict) 수신
    raw = client.search_text(
        text_query=text_query,
        field_mask=field_mask,
        timeout_sec=timeout_sec,
    )

    # 5) raw 응답을 에이전트 친화적인 형태로 정규화
    places_raw = raw.get("places", []) or []
    normalized: List[Dict[str, Any]] = []
    for p in places_raw:
        normalized.append(
            {
                "id": p.get("id"),
                "latitude": p.get("location").get("latitude"),
                "longitude": p.get("location").get("longitude"),
                "display_name": (p.get("displayName") or {}).get("text"),
                "formatted_address": p.get("formattedAddress"),
            }
        )

    # 6) 출력 모델로 감싸서 반환(일관된 출력 형태 유지)
    out = PlacesTextSearchOutput(
        places=[PlaceBrief(**p) for p in normalized if p.get("id")],
        raw=raw,
    )

    # dict 반환
    return out.model_dump()