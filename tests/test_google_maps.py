"""구글맵 주소 만들기, 빌린 브라우저가 읽은 화면 글을 경로로 바꾸기, 브라우저 빌리기·닫기(가짜 Browser Use·Playwright 사용)."""

import threading
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
from playwright.async_api import Error as PlaywrightError

import backend.services.google_maps as google_maps
from backend.models.schedule import TransitRoute
from backend.services.google_maps import MAX_WINDOWS, MapsBrowser, build_map_url, parse_routes
from tests.fakes import route_place

JAPAN = ZoneInfo("Asia/Tokyo")
KOFUKUJI = route_place("ChIJs-w9sog5AWARk0WDN0cPgxE", place_name="고후쿠지")
TODAIJI = route_place("ChIJ3XYIepA5AWARjzzVnT-skPg", place_name="도다이지")
DEPARTURE = datetime(2026, 12, 18, 10, 0, tzinfo=JAPAN)


def screen(*rows: list[str], departure: str = "12월 18일 (금) 오전 10:00") -> dict:
    return {"departure": departure, "rows": list(rows)}


def at(hour: int, minute: int, day: int = 18) -> datetime:
    return datetime(2026, 12, day, hour, minute, tzinfo=JAPAN)


def test_map_url_holds_place_numbers_and_japan_departure():
    # 실제로 이 출발 일시로 열리는 것을 확인한 주소
    expected = (
        "https://www.google.com/maps/dir/A/B/data=!4m12!4m11"
        "!1m2!1m1!1s0x60013988b23decb3:0x11830f4737834593"
        "!1m2!1m1!1s0x600139907a0876dd:0xf890ac3f9dd53c8f"
        "!2m3!6e0!7e2!8j1798378800!3e3?hl=ko"
    )
    departure_at = datetime(2026, 12, 27, 13, 40, tzinfo=JAPAN)

    assert build_map_url(KOFUKUJI, TODAIJI, departure_at) == expected
    assert build_map_url(KOFUKUJI, TODAIJI, departure_at.astimezone(timezone.utc)) == expected


def test_map_url_is_none_when_place_number_is_unknown():
    # ChIJ로 시작하지 않는 place ID에는 장소 번호가 들어 있지 않다
    assert build_map_url(route_place("GhIJ4qlHGtziREAR0raroV6XYUA"), TODAIJI, DEPARTURE) is None


def test_parses_lines_read_from_the_screen():
    # 빌린 브라우저가 실제로 읽은 글(도시샤마에 역 → 뵤도인)
    routes = parse_routes(screen(
        ["대중교통", "1시간 7분", "오전 10:06 (금요일) ~ 오전 11:13", "기차 갓켄도시선 다음 기차 나라선 다음 도보",
         "도시샤마에 역 부터 오전 10:06", "JP¥590 도보 13분"],
        ["대중교통", "1시간 3분", "오전 10:00 (금요일) ~ 오전 11:03",
         "도보 다음 버스 １０１系統［新田辺］ 다음 도보 다음 기차 긴테쓰 교토선 다음 버스 宇治大久保淀線２１ 다음 도보",
         "Doshishajoshidaigakuseimon Bus Stop 부터 오전 10:04", "JP¥1,790 도보 19분"],
    ), DEPARTURE)

    assert routes == [
        TransitRoute(
            departure_at=at(10, 6), arrival_at=at(11, 13), route_summary="갓켄도시선 → 나라선",
            fare_yen=590, walk_minutes=13, boarding_place="도시샤마에 역", boarding_at=at(10, 6),
        ),
        TransitRoute(
            departure_at=at(10, 0), arrival_at=at(11, 3),
            route_summary="버스 １０１系統［新田辺］ → 긴테쓰 교토선 → 버스 宇治大久保淀線２１",
            fare_yen=1790, walk_minutes=19, boarding_place="Doshishajoshidaigakuseimon Bus Stop", boarding_at=at(10, 4),
        ),
    ]


def test_parses_walk_and_route_without_fare():
    # 전 구간 도보에는 시각이 없고, 히로시마 순환버스는 화면에 요금이 없다
    walk, bus = parse_routes(screen(
        ["도보", "21분", "1.5 km", "国際通り 경유"],
        ["대중교통", "16분", "경고 오후 12:19 (목요일) ~ 오후 12:35", "버스 めいぷる～ぷ", "広島城 부터 오후 12:21", "도보 4분"],
        departure="12월 24일 (목) 오후 12:10",
    ), datetime(2026, 12, 24, 12, 10, tzinfo=JAPAN))

    assert walk == TransitRoute(
        departure_at=at(12, 10, 24), arrival_at=at(12, 31, 24), route_summary="도보", walk_minutes=21,
    )
    assert (bus.route_summary, bus.fare_yen, bus.walk_minutes, bus.boarding_place, bus.boarding_at) == (
        "버스 めいぷる～ぷ", None, 4, "広島城", at(12, 21, 24),
    )


def test_route_that_was_not_selected_has_only_times_and_lines():
    # 여러 번 눌러도 선택되지 않은 경로에는 승차 역, 요금, 걷는 시간이 나오지 않는다
    route, = parse_routes(
        screen(["대중교통", "8분", "오전 10:27 ~ 오전 10:35", "도보 다음 기차 도부 스카이트리 라인"]), DEPARTURE,
    )

    assert route == TransitRoute(departure_at=at(10, 27), arrival_at=at(10, 35), route_summary="도부 스카이트리 라인")


def test_reads_long_walk_and_boarding_after_midnight():
    long_walk, after_midnight = parse_routes(screen(
        # 빌린 브라우저가 실제로 읽은 글(가류 산장 → 마쓰야마 공항)
        ["대중교통", "3시간 2분", "오후 5:48 (토요일) ~ 오후 8:50",
         "도보 다음 기차 우치코선 다음 도보 다음 버스 電車連絡余戸ループ線 다음 도보", "이요오즈 역 부터 오후 6:14", "JP¥1,330 도보 1시간 24분"],
        ["대중교통", "40분", "오후 11:50 (토요일) ~ 오전 12:30 (일요일)", "도보 다음 지하철 미도스지선", "난바 부터 오전 12:05", "JP¥240 도보 1시간"],
        departure="12월 19일 (토) 오후 5:30",
    ), at(17, 30, 19))

    assert (long_walk.fare_yen, long_walk.walk_minutes, long_walk.boarding_at) == (1330, 84, at(18, 14, 19))
    assert (after_midnight.walk_minutes, after_midnight.boarding_at) == (60, at(0, 5, 20))


def test_reads_screen_opened_for_today():
    # 오늘 출발로 연 화면에서 실제로 읽은 글(도시샤마에 역 → 뵤도인). 요일이 없고 띄어쓰기가 다르다
    route, = parse_routes(screen(
        ["대중교통", "48분", "오후 2:00~오후 2:48", "지하철 가라스마선 다음 도보 다음 기차 나라선 다음 도보",
         "이마데가와 역부터 오후 2:02", "JP¥500 도보 16분"],
        departure="12월 15일 (화) 오후 1:40",
    ), at(13, 40, 15))

    assert route == TransitRoute(
        departure_at=at(14, 0, 15), arrival_at=at(14, 48, 15), route_summary="가라스마선 → 나라선",
        fare_yen=500, walk_minutes=16, boarding_place="이마데가와 역", boarding_at=at(14, 2, 15),
    )


def test_joins_alternative_lines_with_or():
    route, = parse_routes(screen(
        ["대중교통", "23분", "오전 10:01 ~ 오전 10:24",
         "도보 다음 트램 히로시마전철 2호선 또는 트램 히로시마전철 1호선 다음 도보", "紙屋町東駅 부터 오전 10:05", "JP¥240 도보 12분"],
    ), DEPARTURE)

    assert route.route_summary == "트램 히로시마전철 2호선 또는 트램 히로시마전철 1호선"


@pytest.mark.parametrize(
    ("times", "expected"),
    [
        # 자정을 넘긴 도착
        ("오후 11:50 (금요일) ~ 오전 12:10 (토요일)", (at(23, 50), at(0, 10, 19))),
        # 막차 뒤 다음 날 첫차
        ("오전 5:30 (토요일) ~ 오전 6:05", (at(5, 30, 19), at(6, 5, 19))),
        # 요청보다 조금 이르게 떠나는 경로는 같은 날이다
        ("오후 11:35 (금요일) ~ 오후 11:55", (at(23, 35), at(23, 55))),
    ],
)
def test_reads_times_around_midnight(times, expected):
    route, = parse_routes(
        screen(["대중교통", "20분", times, "지하철 미도스지선", "난바 부터 오후 11:52", "JP¥240"], departure="12월 18일 (금) 오후 11:40"),
        at(23, 40),
    )

    assert (route.departure_at, route.arrival_at) == expected


def test_rejects_result_with_page_error():
    # 화면 구조가 바뀌어 페이지 안 코드가 오류를 내면 기다리지 않고 바로 실패한다
    with pytest.raises(ValueError, match="페이지를 읽는 중 오류"):
        parse_routes({"error": "TypeError: Cannot read properties of null"}, DEPARTURE)


def test_rejects_screen_opened_with_other_departure():
    # 주소 형식이 바뀌면 구글맵은 오류 없이 오늘 날짜로 연다
    with pytest.raises(ValueError, match="출발 일시가 요청과 다릅니다"):
        parse_routes(screen(departure="12월 15일 (화) 오후 2:36"), DEPARTURE)


@pytest.mark.parametrize("lines", [
    # 걸린 시간은 시각이 없는 도보에서만 쓴다
    ["도보", "약 21분", "1.5 km"],
    ["대중교통", "7분", "곧 출발", "기차 나라선"],
    ["대중교통", "7분"],
])
def test_rejects_lines_in_other_format(lines):
    with pytest.raises(ValueError):
        parse_routes(screen(lines), DEPARTURE)


class FakeBrowserUse:
    """빌리기와 닫기만 기록하는 가짜 Browser Use."""

    created: list[dict] = []
    stopped: list[str] = []

    def __init__(self, api_key):
        self.browsers = self

    def create(self, **kwargs):
        self.created.append(kwargs)
        return SimpleNamespace(id=f"session-{len(self.created)}", cdp_url="wss://cdp.test")

    def stop(self, session_id):
        self.stopped.append(session_id)

    def close(self):
        pass


class FakePage:
    def __init__(self, pages: list):
        self.pages = pages
        pages.append(self)

    async def close(self):
        self.pages.remove(self)


class FakeRemoteBrowser:
    """연결한 브라우저. 새 창을 열라는 요청을 받으면 창 하나를 만든다."""

    def __init__(self):
        self.disconnected = False
        self.pages: list[FakePage] = []
        self.contexts = [self]
        self.opened_urls: list[dict] = []

    async def new_browser_cdp_session(self):
        return self

    async def send(self, method, params):
        assert method == "Target.createTarget"
        self.opened_urls.append(params)

    def expect_page(self):
        browser = self

        class Opened:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            @property
            def value(self):
                async def page():
                    return FakePage(browser.pages)
                return page()

        return Opened()

    async def close(self):
        if self.disconnected:
            raise PlaywrightError("Browser has been closed")

    def is_connected(self):
        return not self.disconnected


@pytest.fixture
def remote(monkeypatch):
    # 가짜 Browser Use와 가짜 Playwright로 빌리기부터 닫기까지 실제 코드를 돌린다
    browser = FakeRemoteBrowser()
    monkeypatch.setattr(FakeBrowserUse, "created", [])
    monkeypatch.setattr(FakeBrowserUse, "stopped", [])
    monkeypatch.setattr(google_maps, "BrowserUse", FakeBrowserUse)

    class FakePlaywright:
        def __init__(self):
            self.chromium = self

        async def connect_over_cdp(self, cdp_url):
            if isinstance(browser, Exception):
                raise browser
            return browser

        async def stop(self):
            pass

    class FakeStarter:
        async def start(self):
            return FakePlaywright()

    monkeypatch.setattr(google_maps, "async_playwright", FakeStarter)
    return browser


def test_rents_one_browser_without_proxy_and_returns_it(remote):
    browser = MapsBrowser("TEST-KEY")
    assert FakeBrowserUse.created == []

    first, second = browser.open_window(), browser.open_window()
    # 창을 여러 개 열어도 브라우저는 하나만 빌린다. 프록시를 켜 두면 통신료가 25배라 끈다
    assert [created["proxy_country_code"] for created in FakeBrowserUse.created] == [None]
    assert [params["newWindow"] for params in remote.opened_urls] == [True, True]

    first.close()
    second.close()
    browser.close()
    assert remote.pages == []
    assert FakeBrowserUse.stopped == ["session-1"]


def test_returns_browser_even_if_it_was_disconnected(remote, caplog):
    browser = MapsBrowser("TEST-KEY")
    browser.open_window().close()
    remote.disconnected = True

    # 연결을 끊다가 오류가 나도 이미 만든 시간표를 잃지 않게 경고만 남기고, 빌린 브라우저는 닫는다
    browser.close()
    assert "[브라우저 연결 끊기 실패]" in caplog.text
    assert FakeBrowserUse.stopped == ["session-1"]


def test_returns_browser_when_connection_fails(remote, monkeypatch):
    async def fail(self, cdp_url):
        raise ConnectionError("연결 실패")

    monkeypatch.setattr(google_maps, "async_playwright", lambda: SimpleNamespace(
        start=lambda: _async(SimpleNamespace(chromium=SimpleNamespace(connect_over_cdp=lambda url: fail(None, url)), stop=lambda: _async(None))),
    ))
    browser = MapsBrowser("TEST-KEY")

    with pytest.raises(ConnectionError):
        browser.open_window()
    # 빌린 브라우저를 열어 둔 채 잊으면 요금이 계속 붙는다
    assert FakeBrowserUse.stopped == ["session-1"]


async def _async(value):
    return value


def test_waits_for_a_window_when_too_many_are_open(remote):
    browser = MapsBrowser("TEST-KEY")
    windows = [browser.open_window() for _ in range(MAX_WINDOWS)]
    opened = []
    waiting = threading.Thread(target=lambda: opened.append(browser.open_window()))
    waiting.start()
    waiting.join(timeout=0.2)
    assert opened == []

    windows[0].close()
    waiting.join(timeout=5)
    assert len(opened) == 1

    for window in [*windows[1:], *opened]:
        window.close()
    browser.close()


def test_does_not_rent_when_no_window_was_opened(remote):
    MapsBrowser("TEST-KEY").close()

    assert FakeBrowserUse.created == []
    assert FakeBrowserUse.stopped == []
