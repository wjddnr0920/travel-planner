from typing import Any, Dict, Optional
import requests

class HttpClient:
    """
    그래서 공통 HTTP 호출 기능을 모아둔 클래스
    -> 재시도(backoff), 로깅, 모니터링 등 관리 수월
    """

    def __init__(self, timeout_sec: int = 20):
        # 기본 timeout 값을 인스턴스에 저장
        self.timeout_sec = timeout_sec

    def post_json(
        self,
        url: str,
        headers: Dict[str, str],
        json_body: Dict[str, Any],
        timeout_sec: Optional[int] = None,
    ) -> Any:
        """
        JSON body로 POST 요청을 보내고,
        성공하면 resp.json()을 반환하는 헬퍼 함수.

        - timeout_sec가 None이면 기본 timeout 사용
        - resp.raise_for_status()로 HTTP 4xx/5xx를 예외로 올림
        """
        t = timeout_sec if timeout_sec is not None else self.timeout_sec

        resp = requests.post(url, headers=headers, json=json_body, timeout=t)
        resp.raise_for_status()

        return resp.json()
    
    def get_json(
        self,
        url: str,
        headers: Dict[str, str],
        params: Optional[Dict[str, Any]] = None,
        timeout_sec: Optional[int] = None,
    ) -> Any:
        """
        query params로 GET 요청을 보내고,
        성공하면 resp.json()을 반환하는 헬퍼 함수.
        """
        t = timeout_sec if timeout_sec is not None else self.timeout_sec

        resp = requests.get(url, headers=headers, params=params, timeout=t)
        resp.raise_for_status()

        return resp.json()