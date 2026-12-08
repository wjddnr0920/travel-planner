"""Browser Use 대중교통 조회의 경로 선택·재시도·fallback(가짜 Browser Use 사용)."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from browser_use_sdk.v4 import BrowserUseError

import backend.services.transit as transit_module
from backend.services.transit import BrowserUseTransitProvider, build_directions_url, estimate_travel
from tests.fakes import FakeLlm, route_place

DEPARTURE = datetime(2027, 1, 15, 10, 0, tzinfo=ZoneInfo("Asia/Tokyo"))


class FakeRun:
    def __init__(self, run_id: str):
        self.id = run_id


class FakeStatus:
    def __init__(self, value):
        self.value = value


class FakeRunResult:
    def __init__(self, status, result):
        self.status = FakeStatus(status)
        self.result = result


class BrowserUseRecord:
    """가짜 Browser Use가 받은 요청: 실행 생성(작업 지시·옵션), 완료 대기 제한 시간, 취소한 실행 ID."""

    def __init__(self):
        self.calls: list[tuple[str, dict]] = []
        self.timeouts: list[float] = []
        self.cancelled: list[str] = []


def make_fake_browser_use(script: list, record: BrowserUseRecord, cancel_error: Exception | None):
    # script의 (상태, 결과)를 실행 순서대로 돌려주고 받은 요청을 record에 남긴다.
    # 상태가 "timeout"이면 완료 대기가 제한 시간을 넘긴다. cancel_error가 있으면 취소 요청이 그 오류로 실패한다
    class FakeBrowserUse:
        def __init__(self, *args, **kwargs):
            self.runs = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def create(self, task, **kwargs):
            record.calls.append((task, kwargs))
            return FakeRun(f"run-{len(record.calls)}")

        def wait_for_completion(self, run_id, timeout):
            record.timeouts.append(timeout)
            status, result = script.pop(0)
            if status == "timeout":
                raise TimeoutError(f"Run {run_id} did not complete within {timeout}s")
            return FakeRunResult(status, result)

        def cancel(self, run_id):
            record.cancelled.append(run_id)
            if cancel_error is not None:
                raise cancel_error

    return FakeBrowserUse


@pytest.fixture
def no_sleep(monkeypatch):
    monkeypatch.setattr(transit_module, "sleep", lambda seconds: None)


def make_provider(monkeypatch, script: list, parsed_routes: list, cancel_error: Exception | None = None):
    record = BrowserUseRecord()
    monkeypatch.setattr(transit_module, "BrowserUse", make_fake_browser_use(list(script), record, cancel_error))
    llm = FakeLlm({"transit_parsing": lambda prompt: {"routes": parsed_routes}})
    return BrowserUseTransitProvider("TEST-KEY", llm), record


def route(departure, arrival, minutes, walking_only, summary):
    return {
        "departure_at": departure,
        "arrival_at": arrival,
        "duration_minutes": minutes,
        "walking_only": walking_only,
        "route_summary": summary,
    }


def test_picks_earliest_arrival_departing_after_request(monkeypatch):
    provider, browser = make_provider(monkeypatch, [("completed", "경로 목록")], [
        route(None, None, 25, True, "도보"),
        route("2027-01-15T10:05:00+09:00", "2027-01-15T10:20:00+09:00", 15, False, "미도스지선"),
        route("2027-01-15T09:50:00+09:00", "2027-01-15T10:10:00+09:00", 20, False, "요청 시각 전 출발"),
    ])

    result = provider.lookup(route_place("a"), route_place("b"), DEPARTURE)

    assert result.route_summary == "미도스지선"
    assert result.arrival_at.strftime("%H:%M") == "10:20"
    assert not result.is_estimated
    assert len(browser.calls) == 1


def test_walking_only_route_adds_duration_to_requested_time(monkeypatch):
    provider, _ = make_provider(
        monkeypatch, [("completed", "경로 목록")], [route(None, None, 12, True, "전 구간 도보 12분")],
    )

    result = provider.lookup(route_place("a"), route_place("b"), DEPARTURE)

    assert result.arrival_at.strftime("%H:%M") == "10:12"
    # 해석 결과의 설명과 상관없이 "도보"로만 둔다
    assert result.route_summary == "도보"


def test_falls_back_to_duration_after_three_failures(monkeypatch, no_sleep):
    fallback = '{"success": true, "duration_minutes": 32, "route_summary": "JR 32분"}'
    provider, browser = make_provider(monkeypatch, [("failed", None)] * 3 + [("completed", fallback)], [])

    result = provider.lookup(route_place("a"), route_place("b"), DEPARTURE)

    assert result.is_estimated
    assert result.source_duration_minutes == 32
    assert result.arrival_at == DEPARTURE + timedelta(minutes=32)
    assert len(browser.calls) == 4
    # fallback 실행만 출력 스키마를 지정한다
    assert "output_schema" not in browser.calls[0][1]
    assert "output_schema" in browser.calls[-1][1]


def test_estimates_by_straight_distance_when_fallback_also_fails(monkeypatch, no_sleep):
    provider, browser = make_provider(monkeypatch, [("failed", None)] * 4, [])
    # 난바역 → 오사카성, 직선거리 약 3.3km
    origin = route_place("a", latitude=34.6663, longitude=135.5003)
    destination = route_place("b", latitude=34.6873, longitude=135.5262)

    result = provider.lookup(origin, destination, DEPARTURE)

    assert len(browser.calls) == 4
    assert not result.success
    assert result.is_estimated
    assert result.arrival_at == DEPARTURE + timedelta(minutes=22)
    assert result.route_summary == "[직선거리 기반 추정] 경로 조회에 실패해 직선거리 3.3km를 대중교통 22분으로 추정."


def test_cancels_timed_out_run_and_retries(monkeypatch, no_sleep):
    provider, browser = make_provider(monkeypatch, [("timeout", None), ("completed", "경로 목록")], [
        route("2027-01-15T10:05:00+09:00", "2027-01-15T10:20:00+09:00", 15, False, "미도스지선"),
    ])

    result = provider.lookup(route_place("a"), route_place("b"), DEPARTURE)

    # 제한 시간 안에 끝나지 않은 첫 실행은 취소하고, 다시 조회해 찾은 경로를 쓴다
    assert browser.timeouts == [transit_module.RUN_TIMEOUT_SECONDS] * 2
    assert browser.cancelled == ["run-1"]
    assert (result.route_summary, result.is_estimated) == ("미도스지선", False)


def test_estimates_by_straight_distance_when_every_run_times_out(monkeypatch, no_sleep, caplog):
    # 조회 3번과 fallback이 모두 제한 시간을 넘기고, 취소 요청도 실패한다
    provider, browser = make_provider(
        monkeypatch, [("timeout", None)] * 4, [], cancel_error=BrowserUseError(503, "busy"),
    )

    result = provider.lookup(route_place("a"), route_place("b"), DEPARTURE)

    # 취소하지 못해도 시간 초과로 처리해 다음 조회로 넘어가고, 마지막에는 직선거리로 추정한다
    assert browser.cancelled == ["run-1", "run-2", "run-3", "run-4"]
    assert "[실행 취소 실패] Run ID: run-4" in caplog.text
    assert (result.success, result.is_estimated) == (False, True)
    assert result.route_summary.startswith("[직선거리 기반 추정]")


@pytest.mark.parametrize(
    ("distance_km", "expected"),
    [
        # 1km 이하는 도보: 직선거리 × 1.25 ÷ 시속 4.8km
        (0.8, (13, "도보")),
        (1.0, (16, "도보")),
        # 대중교통: 대기·환승 15분 + 10km까지 km당 2분 + 10km 초과분 km당 1분
        (3.3, (22, "대중교통")),
        (10, (35, "대중교통")),
        (36, (61, "대중교통")),
    ],
)
def test_estimate_travel_by_distance(distance_km, expected):
    assert estimate_travel(distance_km) == expected


def test_directions_url_uses_place_ids_transit_mode_and_korean():
    url = build_directions_url(route_place("pid-a", place_name="A"), route_place("pid-b", place_name="B"))

    assert "origin_place_id=pid-a" in url
    assert "destination_place_id=pid-b" in url
    assert "travelmode=transit" in url
    # 작업 지시가 한국어 화면 기준이다
    assert "hl=ko" in url
