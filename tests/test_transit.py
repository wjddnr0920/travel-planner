"""Browser Use 대중교통 조회의 경로 선택·재시도·fallback(가짜 Browser Use 사용)."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

import backend.services.transit as transit_module
from backend.services.transit import BrowserUseTransitProvider, build_directions_url
from tests.fakes import FakeLlm, route_place

DEPARTURE = datetime(2027, 1, 15, 10, 0, tzinfo=ZoneInfo("Asia/Tokyo"))


class FakeRun:
    id = "run-test"


class FakeStatus:
    def __init__(self, value):
        self.value = value


class FakeRunResult:
    def __init__(self, status, result):
        self.status = FakeStatus(status)
        self.result = result


def make_fake_browser_use(script: list, calls: list):
    # script의 (상태, 결과)를 실행 순서대로 돌려주고 작업 지시를 기록한다
    class FakeBrowserUse:
        def __init__(self, *args, **kwargs):
            self.runs = self

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def create(self, task, **kwargs):
            calls.append((task, kwargs))
            return FakeRun()

        def wait_for_completion(self, run_id):
            return FakeRunResult(*script.pop(0))

    return FakeBrowserUse


@pytest.fixture
def no_sleep(monkeypatch):
    monkeypatch.setattr(transit_module, "sleep", lambda seconds: None)


def make_provider(monkeypatch, script: list, parsed_routes: list):
    calls = []
    monkeypatch.setattr(transit_module, "BrowserUse", make_fake_browser_use(list(script), calls))
    llm = FakeLlm({"transit_parsing": lambda prompt: {"routes": parsed_routes}})
    return BrowserUseTransitProvider("TEST-KEY", llm), calls


def route(departure, arrival, minutes, walking_only, summary):
    return {
        "departure_at": departure,
        "arrival_at": arrival,
        "duration_minutes": minutes,
        "walking_only": walking_only,
        "route_summary": summary,
    }


def test_picks_earliest_arrival_departing_after_request(monkeypatch):
    provider, calls = make_provider(monkeypatch, [("completed", "경로 목록")], [
        route(None, None, 25, True, "도보"),
        route("2027-01-15T10:05:00+09:00", "2027-01-15T10:20:00+09:00", 15, False, "미도스지선"),
        route("2027-01-15T09:50:00+09:00", "2027-01-15T10:10:00+09:00", 20, False, "요청 시각 전 출발"),
    ])

    result = provider.lookup(route_place("a"), route_place("b"), DEPARTURE)

    assert result.route_summary == "미도스지선"
    assert result.arrival_at.strftime("%H:%M") == "10:20"
    assert not result.is_estimated
    assert len(calls) == 1


def test_walking_only_route_adds_duration_to_requested_time(monkeypatch):
    provider, _ = make_provider(monkeypatch, [("completed", "경로 목록")], [route(None, None, 12, True, "도보")])

    result = provider.lookup(route_place("a"), route_place("b"), DEPARTURE)

    assert result.arrival_at.strftime("%H:%M") == "10:12"
    assert result.route_summary == "도보 (도보 12분, 도착 시각 계산)"


def test_falls_back_to_duration_after_three_failures(monkeypatch, no_sleep):
    fallback = '{"success": true, "duration_minutes": 32, "route_summary": "JR 32분"}'
    provider, calls = make_provider(monkeypatch, [("failed", None)] * 3 + [("completed", fallback)], [])

    result = provider.lookup(route_place("a"), route_place("b"), DEPARTURE)

    assert result.is_estimated
    assert result.source_duration_minutes == 32
    assert result.arrival_at == DEPARTURE + timedelta(minutes=32)
    assert len(calls) == 4
    # fallback 실행만 출력 스키마를 지정한다
    assert "output_schema" not in calls[0][1]
    assert "output_schema" in calls[-1][1]


def test_raises_when_fallback_also_fails(monkeypatch, no_sleep):
    provider, _ = make_provider(monkeypatch, [("failed", None)] * 4, [])

    with pytest.raises(RuntimeError, match="기존 교통 조회 3회와 소요 시간 fallback이 모두 실패했습니다"):
        provider.lookup(route_place("a"), route_place("b"), DEPARTURE)


def test_directions_url_uses_place_ids_and_transit_mode():
    url = build_directions_url(route_place("pid-a", place_name="A"), route_place("pid-b", place_name="B"))

    assert "origin_place_id=pid-a" in url
    assert "destination_place_id=pid-b" in url
    assert "travelmode=transit" in url
