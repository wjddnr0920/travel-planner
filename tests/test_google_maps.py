"""구글맵 주소 만들기, 빌린 브라우저가 읽은 화면 글을 경로로 바꾸기, 브라우저를 빌려 명령을 보내고 닫기,
대중교통 경로가 없는 화면과 로봇 확인 화면을 알아채기, 새로 빌리기(가짜 Browser Use와 가짜 크롬 서버 사용)."""

import json
import logging
import socket
import threading
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pytest
import requests
from websockets.exceptions import ConnectionClosed
from websockets.sync.server import serve

import backend.services.google_maps as google_maps
from backend.models.schedule import TransitRoute
from backend.services.google_maps import (
    MAX_RENEWALS,
    MAX_WINDOWS,
    PAGE_STATE,
    PAGE_TEXT,
    ROUTE_ROWS,
    BrowserCommandError,
    GoogleBlockedError,
    MapsBrowser,
    build_map_url,
    parse_drive_minutes,
    parse_routes,
)
from tests.fakes import route_place

JAPAN = ZoneInfo("Asia/Tokyo")
KOFUKUJI = route_place("ChIJs-w9sog5AWARk0WDN0cPgxE", place_name="고후쿠지")
TODAIJI = route_place("ChIJ3XYIepA5AWARjzzVnT-skPg", place_name="도다이지")
DEPARTURE = datetime(2026, 12, 18, 10, 0, tzinfo=JAPAN)
# 로봇 확인 화면(google.com/sorry/)의 글
SORRY_TEXT = (
    "Our systems have detected unusual traffic from your computer network. Please try your request again later. "
    "Why did this happen? IP address: 203.0.113.7 Time: 2026-12-20T05:06:15Z URL: https://www.google.com/maps/dir/A/B"
)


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


def test_shinkansen_keeps_only_line_name():
    # 한국어 화면은 신칸센의 종류를 "KTX"로 보여 준다. 기차처럼 종류를 빼고 노선 이름만 남긴다
    shinkansen, connection = parse_routes(screen(
        ["대중교통", "1시간 2분", "오전 10:05 ~ 오전 11:07", "도보 다음 KTX 산요 신칸센 다음 도보"],
        ["대중교통", "1시간 30분", "오전 10:10 ~ 오전 11:40", "도보 다음 기차 오무라선 다음 KTX 니시규슈 신칸센 다음 도보"],
    ), DEPARTURE)

    assert (shinkansen.route_summary, connection.route_summary) == ("산요 신칸센", "오무라선 → 니시규슈 신칸센")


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


def test_moves_times_read_on_the_nearest_date_to_the_trip_date():
    # 47주 뒤 여행의 시간표가 아직 없어 요일이 같은 12월 18일로 연 화면
    trip_at = DEPARTURE + timedelta(weeks=47)
    result = screen(["대중교통", "7분", "오전 10:06 ~ 오전 10:13", "기차 나라선"])

    route, = parse_routes(result, trip_at, opened_at=DEPARTURE)

    assert (route.departure_at, route.arrival_at) == (trip_at + timedelta(minutes=6), trip_at + timedelta(minutes=13))
    # 화면의 출발 일시는 연 일시와 비교한다
    with pytest.raises(ValueError, match="출발 일시가 요청과 다릅니다"):
        parse_routes(result, trip_at)


@pytest.mark.parametrize("lines", [
    # 걸린 시간은 시각이 없는 도보에서만 쓴다
    ["도보", "약 21분", "1.5 km"],
    ["대중교통", "7분", "곧 출발", "기차 나라선"],
    ["대중교통", "7분"],
])
def test_rejects_lines_in_other_format(lines):
    with pytest.raises(ValueError):
        parse_routes(screen(lines), DEPARTURE)


# 마지막은 도로가 없어 자동차 시간이 나오지 않은 화면
@pytest.mark.parametrize(("drive", "minutes"), [("26분", 26), ("1시간 5분", 65), (None, None)])
def test_reads_drive_time_when_there_is_no_transit_route(drive, minutes):
    result = {**screen(), "drive": drive}

    assert parse_routes(result, DEPARTURE) == []
    assert parse_drive_minutes(result) == minutes


class FakeBrowserUse:
    """빌리기와 닫기만 기록하는 가짜 Browser Use."""

    cdp_url = ""
    created: list[dict] = []
    stopped: list[str] = []

    def __init__(self, api_key):
        self.browsers = self

    def create(self, **kwargs):
        self.created.append(kwargs)
        return SimpleNamespace(id=f"session-{len(self.created)}", cdp_url=self.cdp_url)

    def stop(self, session_id):
        self.stopped.append(session_id)

    def close(self):
        pass


class FakeChrome:
    """명령을 받아 답하는 가짜 크롬 서버. 빌린 브라우저처럼 주소에 인증 값이 있어야 웹소켓 주소를 알려 주고 명령을 받는다.

    경로 목록과 읽은 글은 두 번째로 물었을 때부터 있다. 읽은 글에 연 주소를 넣어 어느 창의 것인지 알 수 있다.
    막힌 브라우저에서 연 주소는 첫 물음부터 로봇 확인 화면이다.
    """

    def __init__(self):
        # 서버의 호스트와 포트
        self.address = ""
        self.commands: list[dict] = []
        # 열린 창(세션 번호)마다 지금 연 주소
        self.windows: dict[str, str] = {}
        self.asked: Counter[tuple[str, str]] = Counter()
        self.refuses_connection = False
        self.never_shows_list = False
        # 경로 목록 대신 대중교통 경로가 없다는 글이 뜬다
        self.has_no_routes = False
        # 구글이 막은 브라우저(연결한 순서, 1부터)
        self.blocked_browsers: set[int] = set()
        self.connected = 0
        # 이 명령에는 답하지 않거나, 받자마자 연결이 끊긴다
        self.ignored_method = ""
        self.disconnecting_method = ""
        # 주소 열기의 답을 바꿔치기한다
        self.navigate_answer: dict = {"result": {"frameId": "1"}}

    def tell_address(self, connection, request):
        if self.refuses_connection:
            return connection.respond(503, "")
        if request.path == "/json/version/?token=secret":
            browser_url = f"ws://{self.address}/devtools/browser/1?token=secret"
            return connection.respond(200, json.dumps({"webSocketDebuggerUrl": browser_url}))
        return None if request.path == "/devtools/browser/1?token=secret" else connection.respond(401, "")

    def talk(self, connection):
        # 빌린 브라우저마다 연결이 하나다
        self.connected += 1
        browser = self.connected
        for message in connection:
            command = json.loads(message)
            self.commands.append(command)
            if command["method"] == self.ignored_method:
                continue
            if command["method"] == self.disconnecting_method:
                connection.socket.shutdown(socket.SHUT_RDWR)
                return
            if command["method"] == "Target.attachToTarget":
                # 크롬은 답을 보내기 전에 번호 없는 알림을 먼저 보낸다
                connection.send(json.dumps({"method": "Target.attachedToTarget", "params": {}}))
                # 빌린 브라우저에서는 보낸 적 없는 번호의 답도 섞여 온다(실제로 받은 번호)
                connection.send(json.dumps({"id": -1073741843, "result": {}}))
            connection.send(json.dumps({"id": command["id"], **self.answer(command, browser)}))

    def answer(self, command: dict, browser: int) -> dict:
        params, window = command["params"], command.get("sessionId")
        match command["method"]:
            case "Target.createTarget":
                return {"result": {"targetId": f"window-{len(self.sent('Target.createTarget'))}"}}
            case "Target.attachToTarget":
                self.windows[params["targetId"]] = ""
                return {"result": {"sessionId": params["targetId"]}}
            case "Target.closeTarget":
                del self.windows[params["targetId"]]
                return {"result": {"success": True}}
            case "Page.navigate":
                self.windows[window] = params["url"]
                for expression in (PAGE_STATE, ROUTE_ROWS):
                    self.asked[window, expression] = 0
                return self.navigate_answer

        self.asked[window, params["expression"]] += 1
        ready = self.asked[window, params["expression"]] > 1
        if params["expression"] == PAGE_STATE:
            if browser in self.blocked_browsers:
                return {"result": {"result": {"value": "blocked"}}}
            state = "no_routes" if self.has_no_routes else "list"
            return {"result": {"result": {"value": state if ready and not self.never_shows_list else ""}}}
        if params["expression"] == PAGE_TEXT:
            return {"result": {"result": {"value": SORRY_TEXT}}}
        if params["expression"] == ROUTE_ROWS:
            return {"result": {"result": {"value": screen([self.windows[window]]) if ready else None}}}
        return {"result": {"result": {"type": "undefined"}}}

    def sent(self, method: str) -> list[dict]:
        return [command["params"] for command in self.commands if command["method"] == method]


@pytest.fixture
def chrome(monkeypatch):
    # 가짜 Browser Use가 빌려주는 가짜 크롬 서버에 실제 코드로 연결한다
    chrome = FakeChrome()
    with serve(chrome.talk, "127.0.0.1", 0, process_request=chrome.tell_address) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        chrome.address = f"127.0.0.1:{server.socket.getsockname()[1]}"
        monkeypatch.setattr(FakeBrowserUse, "cdp_url", f"http://{chrome.address}?token=secret")
        monkeypatch.setattr(FakeBrowserUse, "created", [])
        monkeypatch.setattr(FakeBrowserUse, "stopped", [])
        monkeypatch.setattr(google_maps, "BrowserUse", FakeBrowserUse)
        monkeypatch.setattr(google_maps, "POLL_SECONDS", 0.01)
        yield chrome


def test_rents_one_browser_without_proxy_and_returns_it(chrome):
    browser = MapsBrowser("TEST-KEY")
    assert FakeBrowserUse.created == []

    first, second = browser.open_window(), browser.open_window()
    # 창을 여러 개 열어도 브라우저는 하나만 빌린다. 프록시를 켜 두면 통신료가 25배라 끈다
    assert [created["proxy_country_code"] for created in FakeBrowserUse.created] == [None]
    assert [params["newWindow"] for params in chrome.sent("Target.createTarget")] == [True, True]

    first.close()
    second.close()
    browser.close()
    assert chrome.windows == {}
    assert FakeBrowserUse.stopped == ["session-1"]


def test_windows_read_at_the_same_time_get_their_own_answers(chrome):
    browser = MapsBrowser("TEST-KEY")
    windows = [browser.open_window() for _ in range(MAX_WINDOWS)]

    # 창마다 주소를 바꿔 가며 세 번 읽는다
    def read_in_turn(number: int) -> list[str]:
        return [windows[number].read(f"https://maps.test/{number}/{leg}")["rows"][0][0] for leg in range(3)]

    with ThreadPoolExecutor(MAX_WINDOWS) as pool:
        read = list(pool.map(read_in_turn, range(MAX_WINDOWS)))
    browser.close()

    assert read == [[f"https://maps.test/{number}/{leg}" for leg in range(3)] for number in range(MAX_WINDOWS)]


@pytest.mark.parametrize(
    ("setting", "reason"),
    [
        ({"never_shows_list": True}, "경로 목록이 뜨지 않았습니다"),
        # 페이지가 멈추면 묻는 말에도 답이 오지 않는다
        ({"ignored_method": "Runtime.evaluate"}, "답하지 않았습니다: Runtime.evaluate"),
    ],
)
def test_stops_waiting_for_a_slow_page(chrome, monkeypatch, setting, reason):
    monkeypatch.setattr(google_maps, "LIST_LIMIT_SECONDS", 0.2)
    vars(chrome).update(setting)
    browser = MapsBrowser("TEST-KEY")

    with pytest.raises(TimeoutError, match=reason):
        browser.open_window().read("https://maps.test")
    browser.close()


@pytest.mark.parametrize(
    ("answer", "reason"),
    [
        ({"result": {"frameId": "1", "errorText": "net::ERR_CONNECTION_RESET"}}, "net::ERR_CONNECTION_RESET"),
        ({"error": {"code": -32001, "message": "Session with given id not found."}}, "Page.navigate: Session with given id"),
    ],
)
def test_reports_why_the_address_was_not_opened(chrome, answer, reason):
    chrome.navigate_answer = answer
    browser = MapsBrowser("TEST-KEY")

    with pytest.raises(BrowserCommandError, match=reason):
        browser.open_window().read("https://maps.test")
    browser.close()


def test_tells_when_there_is_no_transit_route(chrome):
    browser = MapsBrowser("TEST-KEY")
    window = browser.open_window()
    assert not window.read("https://maps.test/1")["no_routes"]

    chrome.has_no_routes = True
    assert window.read("https://maps.test/2")["no_routes"]
    window.close()
    browser.close()


def test_notices_robot_check_without_waiting_for_the_list(chrome):
    chrome.blocked_browsers = {1}
    browser = MapsBrowser("TEST-KEY")
    window = browser.open_window()

    # 몇 번째로 연 주소인지, 열린 창 수, 빌린 뒤 지난 시간, 화면 글을 로그에 남길 수 있게 담는다
    with pytest.raises(GoogleBlockedError, match=r"1번째로 연 주소, 열린 창 1개, 빌린 지 \d+초\n화면: Our systems"):
        window.read("https://maps.test")
    window.close()
    browser.close()

    # 경로 목록을 기다리는 제한 시간(30초)을 쓰지 않고 첫 물음에서 알아챈다
    assert chrome.asked["window-1", PAGE_STATE] == 1


def test_renews_the_browser_once_and_opens_later_windows_there(chrome):
    chrome.blocked_browsers = {1}
    browser = MapsBrowser("TEST-KEY")
    first, second = browser.open_window(), browser.open_window()

    with pytest.raises(GoogleBlockedError, match="열린 창 2개"):
        first.read("https://maps.test/1")
    # 다른 날 창도 같은 IP라 막히지만, 이미 새로 빌렸으면 또 빌리지 않는다
    assert browser.renew(first) and browser.renew(second)
    assert len(FakeBrowserUse.created) == 2

    first.close()
    second.close()
    renewed = browser.open_window()
    assert renewed.read("https://maps.test/2")["rows"][0][0] == "https://maps.test/2"
    renewed.close()
    browser.close()
    # 막힌 브라우저도 단계가 끝날 때 함께 돌려준다
    assert FakeBrowserUse.stopped == ["session-1", "session-2"]


def test_gives_up_when_the_renewed_browser_is_also_blocked(chrome, caplog):
    chrome.blocked_browsers = set(range(1, MAX_RENEWALS + 2))
    browser = MapsBrowser("TEST-KEY")
    window = browser.open_window()

    for _ in range(MAX_RENEWALS):
        with pytest.raises(GoogleBlockedError):
            window.read("https://maps.test")
        assert browser.renew(window)
        window.close()
        window = browser.open_window()

    # 새로 빌린 브라우저에서는 연 주소의 순번을 새로 센다
    with pytest.raises(GoogleBlockedError, match="1번째로 연 주소"):
        window.read("https://maps.test")
    assert not browser.renew(window)
    assert browser.blocked
    window.close()
    browser.close()

    assert len(FakeBrowserUse.created) == 1 + MAX_RENEWALS
    assert "새로 빌린 브라우저에서도 읽지 못해" in caplog.text


def test_fails_at_once_and_returns_browser_when_the_connection_is_lost(chrome, caplog):
    chrome.disconnecting_method = "Page.navigate"
    browser = MapsBrowser("TEST-KEY")
    window = browser.open_window()

    # 답을 기다리는 제한 시간(30초)을 다 쓰지 않고 바로 끝난다
    with ThreadPoolExecutor(1) as pool, pytest.raises(ConnectionClosed):
        pool.submit(window.read, "https://maps.test").result(timeout=10)

    # 창을 닫다가 오류가 나도 이미 만든 시간표를 잃지 않게 경고만 남기고, 빌린 브라우저는 닫는다
    window.close()
    browser.close()
    assert "[창 닫기 실패]" in caplog.text
    assert FakeBrowserUse.stopped == ["session-1"]


def test_keeps_the_browser_token_out_of_the_log(chrome, caplog):
    # 인증 값이 있으면 열려 있는 동안 누구나 빌린 브라우저를 조종할 수 있다
    caplog.set_level(logging.INFO)
    browser = MapsBrowser("TEST-KEY")
    browser.open_window()
    browser.close()

    assert "[브라우저 빌림]" in caplog.text
    assert "secret" not in caplog.text


def test_returns_browser_when_connection_fails(chrome):
    chrome.refuses_connection = True
    browser = MapsBrowser("TEST-KEY")

    with pytest.raises(requests.HTTPError):
        browser.open_window()
    # 빌린 브라우저를 열어 둔 채 잊으면 요금이 계속 붙는다
    assert FakeBrowserUse.stopped == ["session-1"]


def test_waits_for_a_window_when_too_many_are_open(chrome):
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


def test_does_not_rent_when_no_window_was_opened(chrome):
    MapsBrowser("TEST-KEY").close()

    assert FakeBrowserUse.created == []
    assert FakeBrowserUse.stopped == []
