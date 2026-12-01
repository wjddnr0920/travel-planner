"""Browser Use 대중교통 조회의 경로 선택·재시도·fallback(가짜 Browser Use 사용)."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

import backend.services.transit as transit_module
from backend.services.transit import BrowserUseTransitProvider, build_directions_url, estimate_travel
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


def test_estimates_by_straight_distance_when_fallback_also_fails(monkeypatch, no_sleep):
    provider, calls = make_provider(monkeypatch, [("failed", None)] * 4, [])
    # 난바역 → 오사카성, 직선거리 약 3.3km
    origin = route_place("a", latitude=34.6663, longitude=135.5003)
    destination = route_place("b", latitude=34.6873, longitude=135.5262)

    result = provider.lookup(origin, destination, DEPARTURE)

    assert len(calls) == 4
    assert not result.success
    assert result.is_estimated
    assert result.arrival_at == DEPARTURE + timedelta(minutes=22)
    assert result.route_summary == "[직선거리 기반 추정] 경로 조회에 실패해 직선거리 3.3km를 대중교통 22분으로 추정."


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


def test_directions_url_uses_place_ids_and_transit_mode():
    url = build_directions_url(route_place("pid-a", place_name="A"), route_place("pid-b", place_name="B"))

    assert "origin_place_id=pid-a" in url
    assert "destination_place_id=pid-b" in url
    assert "travelmode=transit" in url
