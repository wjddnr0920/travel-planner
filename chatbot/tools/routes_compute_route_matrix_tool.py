from typing import Any, Dict, List
from langchain_core.tools import tool

from chatbot.config.settings import get_settings
from chatbot.clients.http import HttpClient
from chatbot.clients.google_routes_client import GoogleRoutesClient
from chatbot.domain.routes import ComputeRouteMatrixInput, ComputeRouteMatrixOutput, RouteMatrixElement
from chatbot.utils.routes_matrix import to_placeid_matrix

@tool(
    name="google_routes_compute_route_matrix",
    args_schema=ComputeRouteMatrixInput,
)
def google_routes_compute_route_matrix(
    origins: List[Dict[str, Any]],
    destinations: List[Dict[str, Any]],
    travel_mode: str = "DRIVE",
    routing_preference: str = "TRAFFIC_UNAWARE",
    departure_time_rfc3339: str | None = None,
    language_code: str = "ko-KR",
    units: str = "METRIC",
    field_mask: str | None = None,
    timeout_sec: int | None = None,
) -> Dict[str, Any]:
    """
    Google Routes API의 ComputeRouteMatrix로
    origin 여러 개 × destination 여러 개 조합의 거리/시간을 계산한다.

    Returns:
      {
        "elements": [...정규화 element...],
        "raw": [...원본 리스트...]
      }
    """

    # 1) 설정 로드
    settings = get_settings()

    # 2) HTTP 공통 클라이언트
    http = HttpClient(timeout_sec=settings.GOOGLE_TIMEOUT_SEC)

    # 3) Routes API Client 생성
    client = GoogleRoutesClient(
        api_key=settings.GOOGLE_MAPS_API_KEY,
        http=http,
        default_field_mask=settings.GOOGLE_ROUTE_MATRIX_FIELD_MASK,
    )

    # 4) API 호출 (raw는 element 리스트)
    raw = client.compute_route_matrix(
        origins=origins,
        destinations=destinations,
        travel_mode=travel_mode,
        routing_preference=routing_preference,
        departure_time_rfc3339=departure_time_rfc3339,
        language_code=language_code,
        units=units,
        field_mask=field_mask,
        timeout_sec=timeout_sec,
    )

    # 5) raw → placeId 기반 2중 dict 행렬 변환
    matrix = to_placeid_matrix(
        origins=origins,
        destinations=destinations,
        elements=raw,
        include_raw=False,  # raw까지 넣으면 출력이 커짐(필요하면 True)
    )

    # 6) Pydantic 모델로 일관된 출력 유지
    out = ComputeRouteMatrixOutput(matrix=matrix, raw=raw)

    # 7) tool 출력
    return out.model_dump()