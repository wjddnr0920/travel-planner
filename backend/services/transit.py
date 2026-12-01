"""Browser Use로 Google Maps 대중교통 경로를 조회한다.

요청 출발 일시 기준 조회를 최대 3회 시도한다. 모두 실패하면 날짜·시간 설정을 바꾸지 않은
화면의 최단 소요 시간을 요청 출발 시각에 더하는 fallback을 한 번 호출하고, 결과를 추정값으로 표시한다.
"""

import logging
from datetime import datetime, timedelta
from time import sleep
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from browser_use_sdk.v4 import BrowserUse

from backend.config import BROWSER_USE_MODEL
from backend.models.llm_outputs import TransitCandidates, TransitDurationResult
from backend.models.routes import RoutePlace
from backend.models.schedule import TransitResult
from backend.prompts.transit import (
    build_transit_duration_fallback_task,
    build_transit_lookup_task,
    build_transit_parse_prompt,
)
from backend.rules import TIMEZONE_NAME
from backend.services.llm import LlmFactory

logger = logging.getLogger(__name__)

# 요청 일시 기준 조회 최대 시도 횟수와 재시도 간격(초)
MAX_LOOKUP_ATTEMPTS = 3
RETRY_DELAY_SECONDS = 2


def build_directions_url(origin: RoutePlace, destination: RoutePlace) -> str:
    # 출발지·도착지 Place ID를 지정한 Google Maps 대중교통 길찾기 URL
    return "https://www.google.com/maps/dir/?" + urlencode({
        "api": 1,
        "origin": origin.place_name,
        "origin_place_id": origin.place_id,
        "destination": destination.place_name,
        "destination_place_id": destination.place_id,
        "travelmode": "transit",
    })


class BrowserUseTransitProvider:
    def __init__(self, api_key: str | None, llm_factory: LlmFactory):
        if not api_key:
            raise RuntimeError("BROWSER_USE_API_KEY 환경 변수가 설정되지 않았습니다.")

        self._api_key = api_key
        self._llm_factory = llm_factory

    def lookup(
        self,
        origin: RoutePlace,
        destination: RoutePlace,
        departure_at: datetime,
    ) -> TransitResult:
        """요청 일시 기준 조회를 재시도하고, 모두 실패하면 소요 시간 fallback을 쓴다."""
        for attempt in range(1, MAX_LOOKUP_ATTEMPTS + 1):
            try:
                return self._lookup_at_departure(origin, destination, departure_at)

            # 화면 조회·해석 실패만 재시도하고, 그 외 오류(코드 버그·인증·사용 한도 등)는 바로 중단
            # RuntimeError: Browser Use 실행 미완료
            # ValueError: 경로 해석·검증 실패(pydantic 검증, 구조화 출력 파싱 오류 포함)
            except (RuntimeError, ValueError) as error:
                logger.warning(
                    "[조회 실패 %d/%d] %s → %s\n%s",
                    attempt,
                    MAX_LOOKUP_ATTEMPTS,
                    origin.place_name,
                    destination.place_name,
                    error,
                )

                if attempt < MAX_LOOKUP_ATTEMPTS:
                    sleep(RETRY_DELAY_SECONDS)

        logger.warning(
            "[Fallback] 날짜·시간 변경 없이 최단 소요 시간 조회: %s → %s",
            origin.place_name,
            destination.place_name,
        )

        try:
            return self._lookup_duration_fallback(origin, destination, departure_at)

        except Exception as error:
            raise RuntimeError(
                "기존 교통 조회 3회와 소요 시간 fallback이 "
                "모두 실패했습니다: "
                f"{origin.place_name} → {destination.place_name}"
            ) from error

    def _lookup_at_departure(
        self,
        origin: RoutePlace,
        destination: RoutePlace,
        departure_at: datetime,
    ) -> TransitResult:
        """요청 출발 일시를 설정해 가장 일찍 도착하는 표시 경로를 찾는다."""
        japan_tz = ZoneInfo(TIMEZONE_NAME)
        requested_at = departure_at.astimezone(japan_tz)

        url = build_directions_url(origin, destination)

        # 1. Browser Use가 화면에 표시된 경로를 모두 읽는다.
        task = build_transit_lookup_task(url, requested_at)

        with BrowserUse(api_key=self._api_key) as client:
            run = client.runs.create(task, model=BROWSER_USE_MODEL)
            logger.info("Run ID: %s", run.id)
            result = client.runs.wait_for_completion(run.id)

        if result.status.value != "completed" or not result.result:
            raise RuntimeError(
                f"교통 조회 실패: {origin.place_name} → {destination.place_name}"
            )

        # 2. Gemini가 각 행의 시각과 경로 설명을 구조화한다.
        model = self._llm_factory.create("transit_parsing")
        parser = model.with_structured_output(
            TransitCandidates,
            method="json_schema",
        )

        candidates = parser.invoke(build_transit_parse_prompt(requested_at, result.result))

        if not candidates.routes:
            raise ValueError("Google Maps 조회 결과에서 경로 후보를 읽지 못했습니다.")

        # 3. Python이 후보를 검증하고 실제 도착 일시를 비교한다.
        valid_routes = []

        for index, route in enumerate(candidates.routes, start=1):
            start = route.departure_at
            end = route.arrival_at
            summary = route.route_summary

            # 화면에 도보 소요 시간만 있으면 요청 시각에 더한다.
            if route.walking_only and start is None and end is None:
                minutes = route.duration_minutes
                if minutes is None or minutes <= 0:
                    raise ValueError(f"{index}번째 도보 경로의 소요 시간을 확인할 수 없습니다.")

                start = requested_at
                end = start + timedelta(minutes=minutes)
                summary = f"{summary} (도보 {minutes}분, 도착 시각 계산)"

            if start is None or end is None:
                raise ValueError(f"{index}번째 경로의 출발·도착 시각이 누락됐습니다.")
            if start.utcoffset() is None or end.utcoffset() is None:
                raise ValueError(f"{index}번째 경로의 시각에 시간대가 없습니다.")

            start = start.astimezone(japan_tz)
            end = end.astimezone(japan_tz)

            if end < start or (origin.place_id != destination.place_id and end == start):
                raise ValueError(f"{index}번째 경로의 출발·도착 순서가 잘못됐습니다.")
            if start < requested_at:
                continue

            valid_routes.append((end, start, summary))

        if not valid_routes:
            raise ValueError("요청 시각 이후에 출발하는 경로가 없습니다.")

        arrival, departure, summary = min(valid_routes, key=lambda item: item[0])

        return TransitResult(
            success=True,
            departure_at=departure,
            arrival_at=arrival,
            route_summary=summary,
        )

    def _lookup_duration_fallback(
        self,
        origin: RoutePlace,
        destination: RoutePlace,
        departure_at: datetime,
    ) -> TransitResult:
        """화면 설정을 바꾸지 않고 읽은 최단 소요 시간을 요청 출발 시각에 더한다."""
        url = build_directions_url(origin, destination)
        task = build_transit_duration_fallback_task(url)

        # 이전 실행의 세션을 전달하지 않고 새 실행 생성
        with BrowserUse(api_key=self._api_key) as client:
            run = client.runs.create(
                task,
                model=BROWSER_USE_MODEL,
                output_schema=TransitDurationResult.model_json_schema(),
            )

            logger.info("Fallback Run ID: %s", run.id)

            result = client.runs.wait_for_completion(run.id)

            if result.status.value != "completed" or not result.result:
                raise RuntimeError(
                    "소요 시간 fallback 실행 실패: "
                    f"{origin.place_name} → {destination.place_name}"
                )

            duration_result = TransitDurationResult.model_validate_json(
                result.result
            )

        if not duration_result.success:
            raise RuntimeError(
                "소요 시간 fallback 조회 실패: "
                f"{duration_result.route_summary}"
            )

        if duration_result.duration_minutes is None:
            raise ValueError(
                "fallback 성공 응답에 소요 시간이 없습니다."
            )

        # 화면의 출발 시각이 아니라 원래 요청 출발 시각에 더함
        estimated_arrival = departure_at + timedelta(
            minutes=duration_result.duration_minutes
        )

        return TransitResult(
            success=True,
            departure_at=departure_at,
            arrival_at=estimated_arrival,
            route_summary=(
                "[소요 시간 기반 추정] "
                f"{duration_result.route_summary}. "
                "날짜·시간 설정 없이 표시된 소요 시간을 "
                "요청 출발 시각에 더해 도착 시각 계산."
            ),
            is_estimated=True,
            source_duration_minutes=duration_result.duration_minutes,
        )
