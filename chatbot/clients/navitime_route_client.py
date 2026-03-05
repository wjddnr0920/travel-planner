from typing import Any, Dict, Optional
from .http import HttpClient


class NavitimeRouteClient:
    """
    RapidAPI의 NAVITIME Route API 호출만 담당하는 클라이언트.
    """

    def __init__(
        self,
        rapidapi_key: str,
        rapidapi_host: str,
        http: HttpClient,
    ):
        self.rapidapi_key = rapidapi_key
        self.rapidapi_host = rapidapi_host
        self.http = http

    def route_transit(
        self,
        start_lat: float,
        start_lon: float,
        goal_lat: float,
        goal_lon: float,
        start_time: str,
        datum: str = "wgs84",
        term: int = 1440,
        limit: int = 5,
        coord_unit: str = "degree",
        timeout_sec: Optional[int] = None,
    ) -> Dict[str, Any]:
        """
        NAVITIME /route_transit 호출.

        Args:
          start_lat/start_lon: 출발 좌표
          goal_lat/goal_lon: 도착 좌표
          start_time: 예) "2020-08-19T10:00:00" (문서 예시 그대로)
          datum: 기본 wgs84
          term: 검색 시간 범위(분)
          limit: 경로 개수
          coord_unit: degree
        """
        base_url = f"https://{self.rapidapi_host}/route_transit"

        headers = {
            "x-rapidapi-key": self.rapidapi_key,
            "x-rapidapi-host": self.rapidapi_host,
        }

        params: Dict[str, Any] = {
            "start": f"{start_lat},{start_lon}",
            "goal": f"{goal_lat},{goal_lon}",
            "datum": datum,
            "term": term,
            "limit": limit,
            "start_time": start_time,
            "coord_unit": coord_unit,
        }

        return self.http.get_json(
            base_url,
            headers=headers,
            params=params,
            timeout_sec=timeout_sec,
        )