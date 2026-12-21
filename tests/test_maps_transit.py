"""빌린 브라우저 조회의 경로 선택·대중교통이 없는 구간·먼 날짜·재시도·로봇 확인 처리·추정(가짜 창 사용)."""

import logging
import threading
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from websockets.exceptions import ConnectionClosedError

import backend.services.maps_transit as maps_transit
from backend.services.google_maps import BrowserCommandError, GoogleBlockedError, build_map_url
from backend.services.maps_transit import MapsTransitProvider, nearest_same_weekday
from tests.fakes import route_place

DEPARTURE = datetime(2026, 12, 18, 10, 0, tzinfo=ZoneInfo("Asia/Tokyo"))
ORIGIN = route_place("ChIJs-w9sog5AWARk0WDN0cPgxE", latitude=34.6663, longitude=135.5003)
DESTINATION = route_place("ChIJ3XYIepA5AWARjzzVnT-skPg", latitude=34.6873, longitude=135.5262)
TIMEOUT = TimeoutError("제한 시간 안에 경로 목록이 뜨지 않았습니다.")
NOT_OPENED = BrowserCommandError("주소를 열지 못했습니다: net::ERR_CONNECTION_RESET")
BLOCKED = GoogleBlockedError(
    "이 브라우저에서 1번째로 연 주소, 열린 창 1개, 빌린 지 2초\n화면: Our systems have detected unusual traffic"
)


def route(departure: str, arrival: str, steps: str, fare: str = "JP¥240 도보 5분") -> list[str]:
    return ["대중교통", "20분", f"{departure} ~ {arrival}", steps, "난바 부터 오전 10:05", fare]


def screen(*rows: list[str]) -> dict:
    return {"departure": "12월 18일 (금) 오전 10:00", "rows": list(rows), "no_routes": False}


def no_routes_screen(drive: str | None) -> dict:
    # 대중교통 경로가 없다는 글과 자동차 시간이 나온 화면
    return {**screen(), "no_routes": True, "drive": drive}


class FakeWindow:
    """정해 둔 결과를 순서대로 돌려주거나 오류를 낸다."""

    def __init__(self, script: list):
        self.script = script
        self.urls: list[str] = []
        self.closed = False

    def read(self, url: str) -> dict:
        self.urls.append(url)
        result = self.script.pop(0)
        if isinstance(result, Exception):
            raise result
        # 함수면 불러서 그 결과를 돌려준다(읽는 중에 멈춰 있게 할 때)
        return result() if callable(result) else result

    def close(self) -> None:
        self.closed = True


class FakeMapsBrowser:
    script: list = []
    windows: list[FakeWindow] = []
    closed = 0
    # 로봇 확인 화면이 떴을 때 새로 빌렸는지를 차례로 답한다. 못 빌렸다고 답한 뒤로는 막힌 상태다
    renew_answers: list[bool] = []
    blocked = False

    def __init__(self, api_key: str):
        pass

    def open_window(self) -> FakeWindow:
        window = FakeWindow(self.script)
        self.windows.append(window)
        return window

    def renew(self, window: FakeWindow) -> bool:
        renewed = self.renew_answers.pop(0)
        FakeMapsBrowser.blocked = not renewed
        return renewed

    def close(self) -> None:
        FakeMapsBrowser.closed += 1


@pytest.fixture
def browser(monkeypatch):
    monkeypatch.setattr(FakeMapsBrowser, "script", [])
    monkeypatch.setattr(FakeMapsBrowser, "windows", [])
    monkeypatch.setattr(FakeMapsBrowser, "closed", 0)
    monkeypatch.setattr(FakeMapsBrowser, "renew_answers", [])
    monkeypatch.setattr(FakeMapsBrowser, "blocked", False)
    monkeypatch.setattr(maps_transit, "MapsBrowser", FakeMapsBrowser)
    monkeypatch.setattr(maps_transit, "sleep", lambda seconds: None)
    # 이틀 뒤 여행이다. 먼 여행은 테스트에서 따로 정한다
    monkeypatch.setattr(maps_transit, "japan_now", lambda: DEPARTURE - timedelta(days=2))
    return FakeMapsBrowser


def test_picks_earliest_arrival_leaving_after_request(browser):
    browser.script.extend([screen(
        route("오전 10:05", "오전 10:40", "지하철 미도스지선"),
        route("오전 10:10", "오전 10:30", "기차 오사카 순환선", "JP¥190 도보 3분"),
        # 요청보다 먼저 떠나면 일찍 도착해도 탈 수 없다
        route("오전 9:58", "오전 10:20", "버스 12"),
    )])

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        result = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    assert (result.route_summary, result.fare_yen, result.is_estimated) == ("오사카 순환선", 190, False)
    assert result.arrival_at == DEPARTURE + timedelta(minutes=30)
    # 고르지 않은 경로도 화면 순서대로 모두 남긴다
    assert [(item.route_summary, item.fare_yen, item.walk_minutes) for item in result.routes] == [
        ("미도스지선", 240, 5), ("오사카 순환선", 190, 3), ("버스 12", 240, 5),
    ]
    # 하루가 끝나면 창을, 단계가 끝나면 브라우저를 닫는다
    assert [window.closed for window in browser.windows] == [True]
    assert browser.closed == 1


def test_uses_taxi_time_where_there_is_no_transit(browser):
    browser.script.extend([no_routes_screen("26분"), screen(route("오전 10:05", "오전 10:20", "버스 12"))])

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        taxi = day.lookup(ORIGIN, DESTINATION, DEPARTURE)
        rest = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    assert (taxi.no_transit, taxi.is_estimated, taxi.route_summary) == (True, False, "택시 기준")
    assert (taxi.departure_at, taxi.arrival_at) == (DEPARTURE, DEPARTURE + timedelta(minutes=26))
    # 첫 조회여도 실패로 보지 않아 다시 읽거나 새로 빌리지 않고, 다음 구간은 평소처럼 조회한다
    assert (rest.no_transit, rest.route_summary) == (False, "버스 12")
    assert [len(window.urls) for window in browser.windows] == [2]


def test_estimates_where_there_is_neither_transit_nor_road(browser, caplog):
    browser.script.append(no_routes_screen(None))

    with caplog.at_level(logging.ERROR), MapsTransitProvider("TEST-KEY").open_session() as session:
        with session.open_day() as day:
            result = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    # 직선거리 약 3.3km
    assert (result.no_transit, result.is_estimated) == (True, True)
    assert result.arrival_at == DEPARTURE + timedelta(minutes=22)
    # 화면은 제대로 읽은 것이므로 에이전트 조회로 바꾸라고 하지 않는다
    assert "TRANSIT_LOOKUP=agent" not in caplog.text


def test_does_not_trust_a_no_transit_screen_opened_with_other_departure(browser):
    other_day = {**no_routes_screen("26분"), "departure": "12월 15일 (화) 오전 10:00"}
    browser.script.extend([other_day, screen(route("오전 10:05", "오전 10:20", "버스 12"))])

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        result = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    assert (result.no_transit, result.route_summary) == (False, "버스 12")


@pytest.fixture
def far_trip(monkeypatch):
    # 47주 이틀 뒤 여행이라 시간표가 아직 없다. 요일이 같은 가장 가까운 날짜는 1월 23일이다
    monkeypatch.setattr(maps_transit, "japan_now", lambda: DEPARTURE - timedelta(weeks=47, days=2))


def test_uses_the_nearest_week_timetable_for_a_far_trip(browser, far_trip):
    nearest = {**screen(route("오전 10:05", "오전 10:20", "버스 12")), "departure": "1월 23일 (금) 오전 10:00"}
    browser.script.extend([no_routes_screen("26분"), nearest])

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        result = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    assert (result.route_summary, result.fare_yen) == ("버스 12", 240)
    assert (result.uses_current_timetable, result.no_transit, result.is_estimated) == (True, False, False)
    # 시각은 가까운 날짜에서 읽고 날짜는 여행 날짜다
    assert (result.departure_at, result.arrival_at) == (DEPARTURE + timedelta(minutes=5), DEPARTURE + timedelta(minutes=20))
    assert browser.windows[0].urls == [
        build_map_url(ORIGIN, DESTINATION, opened_at) for opened_at in (DEPARTURE, DEPARTURE - timedelta(weeks=47))
    ]


def test_uses_taxi_time_when_the_nearest_week_has_no_transit_either(browser, far_trip):
    nearest = {**no_routes_screen("26분"), "departure": "1월 23일 (금) 오전 10:00"}
    browser.script.extend([no_routes_screen("26분"), nearest])

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        result = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    assert (result.no_transit, result.uses_current_timetable) == (True, False)
    assert result.arrival_at == DEPARTURE + timedelta(minutes=26)


@pytest.mark.parametrize(
    ("ahead", "expected"),
    [
        # 일주일 안이면 그대로
        (timedelta(days=6, hours=23), timedelta(days=6, hours=23)),
        (timedelta(weeks=1, hours=1), timedelta(hours=1)),
        (timedelta(weeks=47, days=2), timedelta(days=2)),
        # 지난 날짜면 다음에 오는 같은 요일
        (timedelta(days=-1), timedelta(days=6)),
    ],
)
def test_nearest_same_weekday(ahead, expected):
    assert nearest_same_weekday(DEPARTURE + ahead, now=DEPARTURE) == DEPARTURE + expected


def test_reads_again_in_the_same_window_after_failures(browser):
    browser.script.extend([
        screen(route("오전 10:05", "오전 10:40", "지하철 미도스지선")),
        TIMEOUT,
        NOT_OPENED,
        screen(route("오전 10:05", "오전 10:20", "버스 12")),
    ])

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        day.lookup(ORIGIN, DESTINATION, DEPARTURE)
        # 첫 조회가 아니면 페이지가 뜨지 않아도 새로 빌리지 않고 같은 창에서 다시 읽는다
        result = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    assert result.route_summary == "버스 12"
    assert len(browser.windows) == 1
    assert len(browser.windows[0].urls) == 4


def test_reads_the_first_lookup_in_a_new_browser_when_the_page_does_not_load(browser):
    browser.script.extend([TIMEOUT, screen(route("오전 10:05", "오전 10:20", "버스 12"))])
    browser.renew_answers.append(True)

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        result = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    assert result.route_summary == "버스 12"
    # 첫 조회는 같은 창에서 다시 읽지 않고, 새로 빌린 브라우저에 연 창에서 읽는다
    assert [(len(window.urls), window.closed) for window in browser.windows] == [(1, True), (1, True)]


def test_first_lookup_does_not_renew_when_the_screen_does_not_fit(browser):
    wrong_day = {**screen(), "departure": "12월 15일 (화) 오전 10:00"}
    browser.script.extend([wrong_day, screen(route("오전 10:05", "오전 10:20", "버스 12"))])

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        result = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    # 화면은 떴는데 경로가 맞지 않은 것은 새 브라우저에서도 같으므로 같은 창에서 다시 읽는다
    assert result.route_summary == "버스 12"
    assert [len(window.urls) for window in browser.windows] == [2]


def test_tells_to_switch_when_the_first_lookup_fails_in_both_browsers(browser, caplog):
    browser.script.extend([TIMEOUT, TIMEOUT])
    browser.renew_answers.extend([True, False])

    with caplog.at_level(logging.ERROR), MapsTransitProvider("TEST-KEY").open_session() as session:
        for _ in range(2):
            with session.open_day() as day:
                assert day.lookup(ORIGIN, DESTINATION, DEPARTURE).is_estimated

    # 새로 빌린 브라우저에서도 페이지가 뜨지 않으면 다른 날은 묻지 않고, 구글맵이 바뀌었을 수 있다고 알린다
    assert [len(window.urls) for window in browser.windows] == [1, 1]
    assert "구간 1개를 하나도 읽지 못했습니다" in caplog.text
    assert "TRANSIT_LOOKUP=agent" in caplog.text


def test_estimates_by_straight_distance_after_three_failures(browser, caplog):
    wrong_day = {**screen(), "departure": "12월 15일 (화) 오전 10:00"}
    browser.script.extend([
        screen(route("오전 10:05", "오전 10:40", "지하철 미도스지선")),
        TIMEOUT,
        wrong_day,
        {"error": "TypeError"},
        screen(route("오전 10:05", "오전 10:20", "버스 12")),
    ])

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        day.lookup(ORIGIN, DESTINATION, DEPARTURE)
        failed = day.lookup(ORIGIN, DESTINATION, DEPARTURE)
        read = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    # 직선거리 약 3.3km
    assert failed.arrival_at == DEPARTURE + timedelta(minutes=22)
    assert (failed.success, failed.is_estimated, failed.fare_yen, failed.routes) == (False, True, None, [])
    # 실패한 구간만 추정하고 다음 구간은 다시 조회한다
    assert read.route_summary == "버스 12"
    assert "하나도 읽지 못했습니다" not in caplog.text


def test_tells_to_switch_when_no_leg_could_be_read(browser, caplog):
    # 화면 글의 형식이 모두 다르면 구글맵이 바뀐 것이다
    browser.script.extend([{"error": "TypeError"}] * 6)

    with caplog.at_level(logging.ERROR), MapsTransitProvider("TEST-KEY").open_session() as session:
        for _ in range(2):
            with session.open_day() as day:
                assert day.lookup(ORIGIN, DESTINATION, DEPARTURE).is_estimated

    assert "구간 2개를 하나도 읽지 못했습니다" in caplog.text
    assert "TRANSIT_LOOKUP=agent" in caplog.text


def test_reads_in_a_renewed_browser_after_robot_check(browser, caplog):
    browser.script.extend([BLOCKED, screen(route("오전 10:05", "오전 10:20", "버스 12"))])
    browser.renew_answers.append(True)

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        result = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    assert result.route_summary == "버스 12"
    # 막힌 창은 닫고, 새로 빌린 브라우저에 연 창에서 같은 주소를 다시 읽는다
    assert [window.closed for window in browser.windows] == [True, True]
    assert browser.windows[0].urls == browser.windows[1].urls
    assert "[구글 로봇 확인]" in caplog.text
    assert "1번째로 연 주소" in caplog.text


def test_estimates_the_rest_without_reading_when_the_renewed_browser_is_also_blocked(browser, caplog):
    browser.script.extend([BLOCKED, BLOCKED])
    browser.renew_answers.extend([True, False])

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        blocked = day.lookup(ORIGIN, DESTINATION, DEPARTURE)
        rest = day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    assert (blocked.is_estimated, rest.is_estimated) == (True, True)
    # 새 브라우저도 막힌 뒤로는 주소를 열지 않는다
    assert [len(window.urls) for window in browser.windows] == [1, 1]
    # 구글맵이 바뀐 것이 아니므로 에이전트 조회로 바꾸라고 하지 않는다
    assert "TRANSIT_LOOKUP=agent" not in caplog.text


def test_other_days_start_after_the_first_google_maps_lookup(browser):
    started, release = threading.Event(), threading.Event()

    def first_read() -> dict:
        started.set()
        release.wait(5)
        return screen(route("오전 10:05", "오전 10:20", "버스 12"))

    browser.script.extend([first_read, screen(route("오전 10:05", "오전 10:30", "지하철 미도스지선"))])
    results: dict[str, str] = {}

    def look_up(name: str, day) -> None:
        results[name] = day.lookup(ORIGIN, DESTINATION, DEPARTURE).route_summary

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as first, session.open_day() as second:
        first_reader = threading.Thread(target=look_up, args=("first", first), daemon=True)
        first_reader.start()
        assert started.wait(5)
        second_reader = threading.Thread(target=look_up, args=("second", second), daemon=True)
        second_reader.start()
        second_reader.join(timeout=0.2)
        # 첫 조회가 끝나기 전에는 다른 날이 창을 열지 않는다
        assert second_reader.is_alive()
        assert len(browser.windows) == 1

        release.set()
        for reader in (first_reader, second_reader):
            reader.join(timeout=5)

    assert results == {"first": "버스 12", "second": "미도스지선"}
    assert len(browser.windows) == 2


def test_other_days_start_even_when_the_first_lookup_fails(browser):
    browser.script.extend([ConnectionClosedError(None, None), screen(route("오전 10:05", "오전 10:20", "버스 12"))])
    results = []

    with MapsTransitProvider("TEST-KEY").open_session() as session:
        with pytest.raises(ConnectionClosedError), session.open_day() as first:
            first.lookup(ORIGIN, DESTINATION, DEPARTURE)
        # 첫 조회를 한 날이 실패해도 다른 날이 계속 기다리지 않는다
        with session.open_day() as second:
            reader = threading.Thread(
                target=lambda: results.append(second.lookup(ORIGIN, DESTINATION, DEPARTURE).route_summary), daemon=True,
            )
            reader.start()
            reader.join(timeout=5)

    assert results == ["버스 12"]


def test_fails_the_day_when_the_browser_is_disconnected(browser):
    browser.script.append(ConnectionClosedError(None, None))

    with pytest.raises(ConnectionClosedError), MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        day.lookup(ORIGIN, DESTINATION, DEPARTURE)

    # 다시 시도하지 않고, 빌린 브라우저는 닫는다
    assert len(browser.windows[0].urls) == 1
    assert browser.closed == 1


def test_estimates_without_opening_a_window_when_place_number_is_unknown(browser):
    unknown = route_place("GhIJ4qlHGtziREAR0raroV6XYUA")

    with MapsTransitProvider("TEST-KEY").open_session() as session, session.open_day() as day:
        assert day.lookup(unknown, DESTINATION, DEPARTURE).is_estimated

    assert browser.windows == []
