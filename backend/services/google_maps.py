"""빌린 브라우저로 구글맵 대중교통 경로 목록을 읽는다.

출발 일시가 든 주소를 열고, 페이지 안에서 코드를 돌려 경로마다 화면 글과 요금을 읽는다. 에이전트와 LLM은 쓰지 않는다.
대중교통 경로가 없는 구간이면 같은 화면에 나온 자동차 시간을 읽는다.
공식 길찾기 주소(api=1)에는 출발 일시 칸이 없어, 구글맵이 화면 주소창에 스스로 쓰는 data= 형식으로 주소를 만든다.
브라우저는 Browser Use에서 빌린다. 브라우저 하나에 날짜마다 창을 하나씩 열고, 창 하나에서는 주소만 바꿔 가며 읽는다.
구글이 요청을 자동 요청으로 보고 로봇 확인 화면(google.com/sorry/)으로 보내면, 브라우저를 새로 빌려 IP를 바꾼다.
빌린 브라우저에는 크롬의 원격 조종 명령(CDP)을 웹소켓으로 직접 보내고 그 답만 받는다. Playwright는 지도 조각을 받은 것까지
브라우저에서 일어나는 일을 모두 이 서버로 전달받아, 시간표 하나에 메모리를 150MB쯤 더 쓰므로 쓰지 않는다.

구글맵이 주소 형식이나 화면 구조를 바꾸면 읽지 못한다. 그때는 에이전트 조회로 바꿔 쓴다(backend/services/transit.py).
"""

import base64
import json
import logging
import re
import struct
from collections.abc import Callable
from concurrent.futures import Future
from datetime import datetime, timedelta, timezone
from itertools import count
from threading import Lock, Semaphore, Thread
from time import monotonic, sleep
from typing import Any
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx
import requests
from browser_use_sdk.v4 import BrowserUse, BrowserUseError
from websockets.exceptions import ConnectionClosed
from websockets.sync.client import ClientConnection, connect

from backend.models.routes import RoutePlace
from backend.models.schedule import TransitRoute
from backend.rules import TIMEZONE_NAME

logger = logging.getLogger(__name__)

JAPAN = ZoneInfo(TIMEZONE_NAME)
WEEKDAYS = "월화수목금토일"

# 한 브라우저에 동시에 여는 창 수(날짜마다 하나). 5개를 함께 열면 페이지가 느려져 시간 초과가 잦다.
# 더 긴 여행은 앞 날짜가 끝나기를 기다린다
MAX_WINDOWS = 4
# 빌린 브라우저를 닫지 못해도 저절로 닫히는 시간(분). 요금은 실제로 연 시간만큼만 든다
RENT_TIMEOUT_MINUTES = 30
# 브라우저를 새로 빌리는 횟수(시간표 단계 하나에). 로봇 확인 화면이 뜨거나 첫 조회에서 페이지가 뜨지 않으면 새로 빌린다.
# 새로 빌린 브라우저는 IP가 다르다
MAX_RENEWALS = 1
# 브라우저에 연결하거나 명령의 답을 받기까지 기다리는 시간(초). 주소 열기는 페이지가 바뀌어야 답이 온다
REPLY_LIMIT_SECONDS = 30
# 경로 목록이 뜨기, 경로를 모두 읽기를 기다리는 시간과 다시 물어보는 간격(초).
# 창 4개로 시험했을 때 목록은 13초, 읽기는 11초 안에 끝났다. 읽기는 경로마다 최대 3초씩 다시 누른다
LIST_LIMIT_SECONDS = 30
READ_LIMIT_SECONDS = 30
POLL_SECONDS = 0.2

# 경로 목록이 떴으면 "list", 대중교통 경로가 없다는 글이 떴으면 "no_routes",
# 구글이 로봇 확인 화면(google.com/sorry/)으로 보냈으면 "blocked"
PAGE_STATE = (
    "location.pathname.startsWith('/sorry/') ? 'blocked'"
    " : document.querySelector('[role][data-trip-index]') ? 'list'"
    " : [...document.querySelectorAll('[role=\"alert\"]')]"
    ".some(node => node.innerText.includes('대중교통 경로를 계산할 수 없습니다')) ? 'no_routes' : ''"
)
# 로봇 확인 화면의 글(로그용). 막힌 IP와 시각이 들어 있다
PAGE_TEXT = "document.body.innerText.replace(/\\s+/g, ' ').trim()"

# 경로마다 화면 글을 줄 단위로 읽어 window.routeRows에 담는다.
# - 승차 역, 요금, 걷는 시간은 선택한 경로에만 나오므로 위에서부터 하나씩 눌러 읽는다. 처음부터 선택된 경로를 또 누르면
#   상세 화면으로 넘어가 목록이 사라지므로, 선택되지 않은 경로(role이 link가 아닌 것)만 누른다
# - 구글맵이 누르기를 가끔 무시해서, 선택되지 않으면 1초마다 다시 누른다(최대 3초)
# - 버스·지하철 같은 교통수단 종류는 아이콘에만 있어 아이콘의 설명 글을 읽는다
# - 경로가 없으면 위쪽 이동 수단 칸(예: "운전" 아래 "26분")에서 자동차 시간을 읽는다. 경로가 없다는 글보다 조금 늦게 나오고
#   도로가 없으면 나오지 않으므로 최대 3초 기다린다
READ_ROUTES = r"""(() => {
  window.routeRows = null;

  const read = node => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent;
    if (node.nodeType !== Node.ELEMENT_NODE || getComputedStyle(node).display === 'none') return '';
    if (node.tagName === 'IMG') return ` ${node.alt} `;
    if (node.getAttribute('role') === 'img') return ` ${node.getAttribute('aria-label')} `;
    const text = [...node.childNodes].map(read).join(' ');
    return ['DIV', 'H1', 'H2', 'H3', 'P'].includes(node.tagName) ? `\n${text}\n` : text;
  };
  const linesOf = node => read(node).split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);

  const select = async row => {
    for (let i = 0; i < 60 && row.getAttribute('role') !== 'link'; i++) {
      if (i % 20 === 0) row.click();
      await new Promise(done => setTimeout(done, 50));
    }
  };

  const readDriveTime = async () => {
    for (let i = 0; i < 60; i++) {
      const tab = document.querySelector('[data-travel_mode="0"]');
      const time = tab && linesOf(tab)[1];
      if (time) return time;
      await new Promise(done => setTimeout(done, 50));
    }
    return null;
  };

  (async () => {
    const rows = [];
    for (const row of document.querySelectorAll('[role][data-trip-index]')) {
      await select(row);
      rows.push(linesOf(row));
    }
    const drive = rows.length ? null : await readDriveTime();
    const day = [...document.querySelectorAll('button')].map(b => b.innerText.trim()).find(t => /^\d+월 \d+일 \(.\)$/.test(t));
    const time = document.querySelector('input[name="transit-time"]').value;
    window.routeRows = { departure: `${day} ${time}`, rows, drive };
  })().catch(error => { window.routeRows = { error: String(error) }; });
})()"""
ROUTE_ROWS = "window.routeRows"


def map_place_number(place_id: str) -> str | None:
    # ChIJ…로 시작하는 place ID에는 구글맵 주소가 쓰는 장소 번호 두 개가 들어 있다. 다른 형식이면 None
    raw = base64.urlsafe_b64decode(place_id + "=" * (-len(place_id) % 4))
    if len(raw) != 20 or raw[:3] != b"\x0a\x12\x09" or raw[11] != 0x11:
        return None

    first, second = struct.unpack("<3xQxQ", raw)
    return f"0x{first:x}:0x{second:x}"


def build_map_url(origin: RoutePlace, destination: RoutePlace, departure_at: datetime) -> str | None:
    """출발 일시가 든 구글맵 대중교통 길찾기 주소를 만든다. 장소 번호를 알 수 없는 장소가 있으면 None."""
    origin_number = map_place_number(origin.place_id)
    destination_number = map_place_number(destination.place_id)
    if origin_number is None or destination_number is None:
        return None

    # 8j는 일본 시각의 숫자를 그대로 UTC로 친 초이고, 7e2가 있어야 현지 시각으로 읽는다. 3e3은 대중교통
    seconds = int(departure_at.astimezone(JAPAN).replace(tzinfo=timezone.utc).timestamp())
    # m 뒤의 숫자는 묶음 안에 든 조각 수다. 틀리면 오류 없이 출발 일시만 무시된다
    data = (
        "!4m12!4m11"
        f"!1m2!1m1!1s{origin_number}"
        f"!1m2!1m1!1s{destination_number}"
        f"!2m3!6e0!7e2!8j{seconds}"
        "!3e3"
    )
    # 이름 자리(A/B)와 상관없이 장소 번호대로 열린다
    return f"https://www.google.com/maps/dir/A/B/data={data}?hl=ko"


SCREEN_TIME = re.compile(r"(오전|오후) (\d+):(\d\d)")
# 선택한 경로에만 나오는 글. 예) "난바 부터 오전 10:05"(오늘 출발이면 "난바부터"), "JP¥1,790 도보 1시간 19분"
BOARDING = re.compile(r"(.+?) ?부터 " + SCREEN_TIME.pattern)
FARE = re.compile(r"JP¥([\d,]+)")
WALK = re.compile(r"도보 (\d+시간(?: \d+분)?|\d+분)$")


def _minutes(text: str) -> int:
    match = re.fullmatch(r"(?:(\d+)시간)? ?(?:(\d+)분)?", text)
    if match is None or not text:
        raise ValueError(f"걸린 시간을 읽을 수 없습니다: {text!r}")

    hours, minutes = match.groups()
    return int(hours or 0) * 60 + int(minutes or 0)


def _screen_datetime(half: str, hour: str, minute: str, requested_at: datetime) -> datetime:
    # 화면에는 시각만 있다. 요청 시각보다 한참 이르면 다음 날이다(자정을 넘긴 도착, 막차 뒤의 첫차)
    at = requested_at.replace(hour=int(hour) % 12 + (12 if half == "오후" else 0), minute=int(minute))
    return at if at >= requested_at - timedelta(hours=1) else at + timedelta(days=1)


def _summary(steps: str) -> str:
    # 도보는 빼고, 기차·지하철·신칸센은 노선 이름만, 버스·트램 등 그 밖의 교통수단은 종류를 남긴다.
    # 신칸센은 한국어 화면에 종류가 "KTX"로 나온다(예: "KTX 산요 신칸센")
    parts = []
    for step in steps.split(" 다음 "):
        names = []
        # 같은 구간에 탈 수 있는 노선이 여럿이면 "또는"으로 이어져 있다
        for choice in step.split(" 또는 "):
            kind, _, name = choice.partition(" ")
            if kind != "도보":
                names.append(name if kind in ("기차", "지하철", "KTX") else choice)
        if names:
            parts.append(" 또는 ".join(names))
    return " → ".join(parts)


def _route(lines: list[str], requested_at: datetime) -> TransitRoute:
    # 줄 순서: 종류, 걸린 시간, 출발~도착 시각, 이동 순서, (선택한 경로만) 승차 역과 시각, 요금과 걷는 시간
    kind, duration, *rest = lines

    # 전 구간 도보에는 시각이 없어 요청 시각에 걸린 시간을 더한다
    if kind == "도보":
        walk_minutes = _minutes(duration)
        return TransitRoute(
            departure_at=requested_at,
            arrival_at=requested_at + timedelta(minutes=walk_minutes),
            route_summary="도보",
            walk_minutes=walk_minutes,
        )

    times, steps, *details = rest
    # 시각 앞에는 "경고"·"정보" 같은 표시가 붙기도 한다
    departure_at, arrival_at = (_screen_datetime(*time, requested_at) for time in SCREEN_TIME.findall(times))
    # 선택한 경로에만 나오는 글은 찾지 못해도 경로는 쓴다
    detail = " ".join(details)
    boarding, fare, walk = BOARDING.match(detail), FARE.search(detail), WALK.search(detail)
    return TransitRoute(
        departure_at=departure_at,
        arrival_at=arrival_at,
        route_summary=_summary(steps),
        fare_yen=int(fare[1].replace(",", "")) if fare else None,
        walk_minutes=_minutes(walk[1]) if walk else None,
        boarding_place=boarding[1] if boarding else None,
        boarding_at=_screen_datetime(*boarding.groups()[1:], requested_at) if boarding else None,
    )


def parse_routes(
    result: dict[str, Any], departure_at: datetime, opened_at: datetime | None = None,
) -> list[TransitRoute]:
    """READ_ROUTES가 읽은 결과를 경로 목록으로 바꾼다. 읽다가 오류가 났거나 화면의 출발 일시가 요청과 다르면 ValueError.

    출발 날짜의 시간표가 아직 없어 다른 날짜로 열었으면 opened_at에 연 일시를 준다. 화면에는 시각만 있어 경로의 날짜는
    departure_at을 따른다.
    """
    if "error" in result:
        raise ValueError(f"페이지를 읽는 중 오류: {result['error']}")

    shown_at = (opened_at or departure_at).astimezone(JAPAN)
    half = "오전" if shown_at.hour < 12 else "오후"
    expected = (
        f"{shown_at.month}월 {shown_at.day}일 ({WEEKDAYS[shown_at.weekday()]}) "
        f"{half} {shown_at.hour % 12 or 12}:{shown_at:%M}"
    )
    # 주소 형식이 바뀌면 구글맵은 오류 없이 오늘 날짜로 연다
    if result["departure"] != expected:
        raise ValueError(f"화면의 출발 일시가 요청과 다릅니다: {result['departure']!r} (요청 {expected!r})")

    requested_at = departure_at.astimezone(JAPAN)
    return [_route(lines, requested_at) for lines in result["rows"]]


def parse_drive_minutes(result: dict[str, Any]) -> int | None:
    """대중교통 경로가 없는 화면에 나온 자동차 시간(분). 도로가 없어 나오지 않았으면 None."""
    return _minutes(result["drive"]) if result["drive"] else None


class BrowserCommandError(Exception):
    """빌린 브라우저가 명령을 거절했거나 주소를 열지 못했다."""


class GoogleBlockedError(Exception):
    """구글이 빌린 브라우저의 요청을 자동 요청으로 보고 로봇 확인 화면으로 보냈다. 같은 브라우저로는 다시 열어도 막힌다."""


def _connect(cdp_url: str) -> ClientConnection:
    # 빌린 브라우저의 주소에 물으면 명령을 주고받을 웹소켓 주소를 알려 준다. 주소 뒤의 인증 값(?token=)은 그대로 둬야 한다.
    # httpx는 요청 주소를 서버 로그에 남겨 인증 값이 드러나므로 requests로 묻는다
    version_url = urlsplit(cdp_url)._replace(path="/json/version/").geturl()
    response = requests.get(version_url, timeout=REPLY_LIMIT_SECONDS)
    response.raise_for_status()
    # 여러 스레드가 함께 쓰므로 with로 감싸지 않고 직접 열고 닫는다(legacy)
    return connect(response.json()["webSocketDebuggerUrl"], open_timeout=REPLY_LIMIT_SECONDS, legacy=True)


class _RentedBrowser:
    """빌린 브라우저와의 연결. 만들 때 빌리고 close에서 돌려준다.

    창들이 연결 하나를 함께 쓴다. 명령마다 번호를 붙여 보내고, 답이 오면 같은 번호를 기다리는 스레드에 넘긴다.
    """

    def __init__(self, api_key: str):
        self._client = BrowserUse(api_key=api_key)
        # 프록시를 켜 두면(기본값: 미국 가정용 IP) 통신료가 25배가 된다
        session = self._client.browsers.create(proxy_country_code=None, timeout=RENT_TIMEOUT_MINUTES)
        logger.info("[브라우저 빌림] %s", session.id)
        self._session_id = session.id
        self.rented_at = monotonic()
        # 이 브라우저에서 연 주소의 순번과 지금 열린 창. 로봇 확인 화면이 뜨면 로그에 남긴다
        self.page_numbers = count(1)
        self.windows: set[str] = set()
        self._numbers = count(1)
        self._waiting: dict[int, Future] = {}
        try:
            self._connection = _connect(session.cdp_url)
        except BaseException:
            self._give_back()
            raise
        Thread(target=self._receive_replies, name="maps-browser", daemon=True).start()

    def send(
        self,
        method: str,
        params: dict[str, Any],
        cdp_session: str | None = None,
        limit_seconds: float = REPLY_LIMIT_SECONDS,
    ) -> dict[str, Any]:
        """명령 하나를 보내고 답을 기다린다. 창의 세션 번호(cdp_session)를 주면 그 창에, 주지 않으면 브라우저에 보낸다.

        답이 늦으면 TimeoutError, 브라우저가 거절하면 BrowserCommandError, 연결이 끊기면 ConnectionClosed.
        """
        command = {"id": next(self._numbers), "method": method, "params": params}
        if cdp_session is not None:
            command["sessionId"] = cdp_session

        self._waiting[command["id"]] = waiting = Future()
        self._connection.send(json.dumps(command))
        try:
            reply = waiting.result(limit_seconds)
        except TimeoutError:
            raise TimeoutError(f"브라우저가 제한 시간 안에 답하지 않았습니다: {method}") from None

        if "error" in reply:
            raise BrowserCommandError(f"{method}: {reply['error']['message']}")
        return reply["result"]

    def _receive_replies(self) -> None:
        while True:
            try:
                message = json.loads(self._connection.recv())
            # 연결이 끊기면 답을 기다리던 명령을 바로 실패로 끝낸다
            except ConnectionClosed as error:
                for waiting in list(self._waiting.values()):
                    waiting.set_exception(error)
                return

            # 우리 명령의 답만 넘긴다. 번호가 없는 알림(창에 연결됨 등)과, 빌린 브라우저에서는
            # 보낸 적 없는 음수 번호의 답도 섞여 온다
            waiting = self._waiting.pop(message.get("id"), None)
            if waiting is not None:
                waiting.set_result(message)

    def close(self) -> None:
        # 이미 끊긴 연결을 닫아도 오류가 나지 않는다
        self._connection.close()
        self._give_back()

    def _give_back(self) -> None:
        # 닫지 못해도 시간표 결과는 그대로 쓴다. 닫지 못한 브라우저는 제한 시간이 지나면 저절로 닫힌다
        try:
            self._client.browsers.stop(self._session_id)
        except (BrowserUseError, httpx.TransportError) as error:
            logger.warning(
                "[브라우저 닫기 실패] %s (%d분 안에 저절로 닫힘)\n%s", self._session_id, RENT_TIMEOUT_MINUTES, error,
            )
        else:
            logger.info("[브라우저 닫음] %s", self._session_id)
        finally:
            self._client.close()


class MapsWindow:
    """빌린 브라우저의 창 하나. 만들 때 열고, 주소만 바꿔 가며 여러 구간을 차례로 읽는다."""

    def __init__(self, browser: _RentedBrowser, on_close: Callable[[], None]):
        self._browser = browser
        self._on_close = on_close
        # 탭으로 열면 하나만 보이고 나머지는 가려져 크롬이 느리게 돌리므로 창으로 연다
        opened = browser.send("Target.createTarget", {"url": "about:blank", "newWindow": True})
        self._target_id = opened["targetId"]
        attached = browser.send("Target.attachToTarget", {"targetId": self._target_id, "flatten": True})
        self._cdp_session = attached["sessionId"]
        browser.windows.add(self._target_id)

    def read(self, url: str) -> dict[str, Any]:
        """주소를 열고 화면의 출발 일시와 경로마다 읽은 글을 돌려준다.

        대중교통 경로가 없는 구간이면 no_routes가 True이고, 읽은 경로 대신 자동차 시간(drive)이 있다.
        제한 시간을 넘기면 TimeoutError, 주소를 열지 못하면 BrowserCommandError, 연결이 끊기면 ConnectionClosed,
        로봇 확인 화면이 뜨면 GoogleBlockedError.
        """
        page_number = next(self._browser.page_numbers)
        opened = self._browser.send("Page.navigate", {"url": url}, self._cdp_session)
        if "errorText" in opened:
            raise BrowserCommandError(f"주소를 열지 못했습니다: {opened['errorText']}")

        state = self._wait_for(PAGE_STATE, LIST_LIMIT_SECONDS, "경로 목록이 뜨지 않았습니다.")
        if state == "blocked":
            # 요청이 몰려서 막히는지, 처음부터 막힌 IP인지 가릴 수 있게 남긴다
            rented_seconds = monotonic() - self._browser.rented_at
            raise GoogleBlockedError(
                f"이 브라우저에서 {page_number}번째로 연 주소, 열린 창 {len(self._browser.windows)}개, "
                f"빌린 지 {rented_seconds:.0f}초\n화면: {self._evaluate(PAGE_TEXT, REPLY_LIMIT_SECONDS)}"
            )
        self._evaluate(READ_ROUTES, REPLY_LIMIT_SECONDS)
        result = self._wait_for(ROUTE_ROWS, READ_LIMIT_SECONDS, "경로를 모두 읽지 못했습니다.")
        return {**result, "no_routes": state == "no_routes"}

    def _wait_for(self, expression: str, limit_seconds: float, failure: str) -> Any:
        # 페이지 안에서 식을 되풀이해 계산해, 값이 생기면 돌려준다
        deadline = monotonic() + limit_seconds
        while (left := deadline - monotonic()) > 0:
            value = self._evaluate(expression, left)
            if value:
                return value
            sleep(POLL_SECONDS)
        raise TimeoutError(f"제한 시간 안에 {failure}")

    def _evaluate(self, expression: str, limit_seconds: float) -> Any:
        params = {"expression": expression, "returnByValue": True}
        reply = self._browser.send("Runtime.evaluate", params, self._cdp_session, limit_seconds)
        # 값이 없는 식(undefined)이면 value가 없다
        return reply["result"].get("value")

    def close(self) -> None:
        # 다 쓴 창을 열어 두면 지도를 계속 그려 다른 창이 느려진다. 닫지 못해도 브라우저와 함께 닫힌다
        try:
            self._browser.send("Target.closeTarget", {"targetId": self._target_id})
        except (BrowserCommandError, ConnectionClosed, TimeoutError) as error:
            logger.warning("[창 닫기 실패]\n%s", error)
        finally:
            self._browser.windows.discard(self._target_id)
            self._on_close()


class MapsBrowser:
    """빌린 브라우저 하나를 여러 날짜가 함께 쓰게 한다. 처음 창을 열 때 빌리고 close에서 돌려준다.

    로봇 확인 화면이 뜨거나 첫 조회에서 페이지가 뜨지 않으면 브라우저를 새로 빌리고, 그 뒤로 여는 창은 새 브라우저에 연다.
    """

    def __init__(self, api_key: str):
        self._api_key = api_key
        self._rent_lock = Lock()
        self._windows = Semaphore(MAX_WINDOWS)
        self._rented: _RentedBrowser | None = None
        # 새로 빌려서 더 쓰지 않는 브라우저. 다른 날 창이 아직 쓰고 있을 수 있어 close에서 함께 닫는다
        self._retired: list[_RentedBrowser] = []
        # 새로 빌린 브라우저에서도 읽지 못했으면 True
        self.blocked = False

    def open_window(self) -> MapsWindow:
        """창을 하나 연다. 이미 최대로 열려 있으면 하나가 닫힐 때까지 기다린다."""
        self._windows.acquire()
        try:
            with self._rent_lock:
                if self._rented is None:
                    self._rented = _RentedBrowser(self._api_key)
            return MapsWindow(self._rented, self._windows.release)
        except BaseException:
            self._windows.release()
            raise

    def renew(self, window: MapsWindow) -> bool:
        """창에 로봇 확인 화면이 뜨거나 첫 조회에서 페이지가 뜨지 않으면 부른다. 그 창의 브라우저를 아직 쓰고 있으면 새로 빌린다.

        새로 빌렸거나 다른 날이 이미 새로 빌렸으면 True(창을 다시 열어 이어서 읽는다), 더 빌릴 수 없으면 False.
        """
        with self._rent_lock:
            if self.blocked:
                return False
            if window._browser is not self._rented:
                return True
            if len(self._retired) == MAX_RENEWALS:
                logger.warning("[브라우저 새로 빌리기 끝] 새로 빌린 브라우저에서도 읽지 못해 남은 구간은 조회하지 않고 직선거리로 추정합니다.")
                self.blocked = True
                return False

            logger.warning("[브라우저 새로 빌림] 새 브라우저에서 이어서 읽습니다.")
            # 빌리지 못하면 처음 빌릴 때처럼 오류를 그대로 낸다
            renewed = _RentedBrowser(self._api_key)
            self._retired.append(self._rented)
            self._rented = renewed
            return True

    def close(self) -> None:
        for browser in self._retired:
            browser.close()
        if self._rented is not None:
            self._rented.close()
