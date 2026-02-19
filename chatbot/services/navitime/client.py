from __future__ import annotations

import http.client
import json
import logging
from typing import Any
from urllib.parse import urlencode

from tenacity import (
    before_sleep_log,
    retry,
    retry_if_exception_type,
    stop_after_attempt,
    wait_exponential,
)

from ...domain.models import NavitimeError, NavitimeRetryableError

logger = logging.getLogger(__name__)

RETRYABLE_EXCEPTIONS = (
    OSError,
    TimeoutError,
    http.client.HTTPException,
    NavitimeRetryableError,
)

DEFAULT_RETRY = retry(
    retry=retry_if_exception_type(RETRYABLE_EXCEPTIONS),
    stop=stop_after_attempt(3),
    wait=wait_exponential(multiplier=1, min=1, max=10),
    before_sleep=before_sleep_log(logger, logging.WARNING),
    reraise=True,
)


class NavitimeClient:
    ROUTE_TRANSIT_PATH = "/route_transit"

    def __init__(
        self,
        api_key: str,
        host: str = "navitime-route-totalnavi.p.rapidapi.com",
        timeout_sec: int = 10,
    ) -> None:
        if not api_key or not api_key.strip():
            raise ValueError("api_key is required for NAVITIME client.")
        if not host or not host.strip():
            raise ValueError("host is required for NAVITIME client.")

        self._api_key = api_key
        self._host = host
        self._timeout_sec = max(1, int(timeout_sec))

    @DEFAULT_RETRY
    def route_transit(
        self,
        start: str,
        goal: str,
        start_time: str,
        term: int = 1440,
        limit: int = 5,
        datum: str = "wgs84",
        coord_unit: str = "degree",
    ) -> dict[str, Any]:
        params = {
            "start": start,
            "goal": goal,
            "datum": datum,
            "term": int(term),
            "limit": int(limit),
            "start_time": start_time,
            "coord_unit": coord_unit,
        }

        query = urlencode(params)
        path = f"{self.ROUTE_TRANSIT_PATH}?{query}"

        headers = {
            "x-rapidapi-key": self._api_key,
            "x-rapidapi-host": self._host,
        }

        conn = http.client.HTTPSConnection(self._host, timeout=self._timeout_sec)
        response = None
        payload_bytes = b""
        try:
            conn.request("GET", path, headers=headers)
            response = conn.getresponse()
            payload_bytes = response.read()
        finally:
            conn.close()

        if response is None:
            raise NavitimeRetryableError("NAVITIME response was not received.")

        status = int(response.status)
        body_text = payload_bytes.decode("utf-8", errors="ignore")

        if status == 429 or 500 <= status < 600:
            raise NavitimeRetryableError(
                f"NAVITIME temporary error (status={status}): {body_text[:200]}"
            )
        if status >= 400:
            raise NavitimeError(
                f"NAVITIME request failed (status={status}): {body_text[:200]}"
            )

        try:
            payload = json.loads(body_text)
        except json.JSONDecodeError as exc:
            raise NavitimeError("NAVITIME returned invalid JSON payload.") from exc

        if not isinstance(payload, dict):
            raise NavitimeError("NAVITIME payload must be a JSON object.")
        return payload


def get_navitime_client(
    api_key: str,
    host: str = "navitime-route-totalnavi.p.rapidapi.com",
    timeout_sec: int = 10,
) -> NavitimeClient:
    return NavitimeClient(api_key=api_key, host=host, timeout_sec=timeout_sec)
