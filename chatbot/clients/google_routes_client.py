from typing import Any, Dict, List, Optional
from pydantic import BaseModel
from .http import HttpClient

# Google Routes API Compute Route Matrix 엔드포인트
ROUTE_MATRIX_URL = "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix"

def _to_waypoint(p: Any) -> Dict[str, Any]:
    """
    Google Routes API의 waypoint 형식을 만들기 위한 헬퍼 함수.

    p 예시:
      {"placeId": "ChIJayOTViHY5okRRoq2kGnGg8o"}

    Routes API 문서에서도 origin/destination을 placeId로 지정하는 것을 권장한다.
    (좌표보다 placeId가 더 안정적이고 표현이 명확함)
    """
    # Pydantic 모델이면, dict로 변환
    if isinstance(p, BaseModel):
        p = p.model_dump()

    return {"placeId": p["placeId"]}

class GoogleRoutesClient:
    """
    'Google Routes API' 호출만 담당하는 클라이언트.
    """

    def __init__(self, api_key: str, http: HttpClient, default_field_mask: str):
        self.api_key = api_key
        self.http = http
        self.default_field_mask = default_field_mask

    def compute_route_matrix(
        self,
        origins: List[Dict[str, Any]],
        destinations: List[Dict[str, Any]],
        travel_mode: str = "DRIVE",
        routing_preference: str = "TRAFFIC_UNAWARE",
        departure_time_rfc3339: Optional[str] = None,
        language_code: str = "ko-KR",
        units: str = "METRIC",
        field_mask: Optional[str] = None,
        timeout_sec: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        """
        origin 여러 개 × destination 여러 개 조합에 대해
        거리/시간을 행렬 형태로 계산하는 API.

        응답은 "원소(element) 리스트" 형태이며,
        각 element에 originIndex/destinationIndex가 들어있다.

        Args:
          origins: [{"placeId": "..."} , ...]
          destinations: [{"placeId": "..."} , ...]
          travel_mode: DRIVE/WALK/BICYCLE/TRANSIT/TWO_WHEELER
          routing_preference: TRAFFIC_UNAWARE/TRAFFIC_AWARE/TRAFFIC_AWARE_OPTIMAL
          departure_time_rfc3339: 출발시간(옵션). 교통반영 등에 영향
          language_code: 응답 언어
          units: METRIC/IMPERIAL
          field_mask: 응답 필드 제한
          timeout_sec: 요청 타임아웃

        Returns:
          element들의 리스트 (raw)
        """

        headers = {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": self.api_key,
            "X-Goog-FieldMask": field_mask or self.default_field_mask,
        }

        # Routes API 요청 body 구성
        body: Dict[str, Any] = {
            "origins": [{"waypoint": _to_waypoint(o)} for o in origins],
            "destinations": [{"waypoint": _to_waypoint(d)} for d in destinations],
            "travelMode": travel_mode,
            "languageCode": language_code,
            "units": units,
        }

        # routingPreference는 선택 값이지만 일반적으로 넣는 것이 좋다.
        if routing_preference:
            body["routingPreference"] = routing_preference

        # 출발시간이 있다면 요청에 포함
        if departure_time_rfc3339:
            body["departureTime"] = departure_time_rfc3339

        return self.http.post_json(
            ROUTE_MATRIX_URL,
            headers=headers,
            json_body=body,
            timeout_sec=timeout_sec,
        )