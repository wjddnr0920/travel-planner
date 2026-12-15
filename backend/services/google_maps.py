"""빌린 브라우저로 구글맵 대중교통 경로 목록을 읽는다.

출발 일시가 든 주소를 열고, 페이지 안에서 코드를 돌려 경로마다 화면 글과 요금을 읽는다. 에이전트와 LLM은 쓰지 않는다.
공식 길찾기 주소(api=1)에는 출발 일시 칸이 없어, 구글맵이 화면 주소창에 스스로 쓰는 data= 형식으로 주소를 만든다.
브라우저는 Browser Use에서 빌린다. 브라우저 하나에 날짜마다 창을 하나씩 열고, 창 하나에서는 주소만 바꿔 가며 읽는다.

구글맵이 주소 형식이나 화면 구조를 바꾸면 읽지 못한다. 그때는 에이전트 조회로 바꿔 쓴다(backend/services/transit.py).
"""

import asyncio
import base64
import logging
import re
import struct
import sys
from collections.abc import Callable, Coroutine
from datetime import datetime, timedelta, timezone
from threading import Lock, Semaphore, Thread
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from browser_use_sdk.v4 import BrowserUse, BrowserUseError
from playwright.async_api import Browser, Page, Playwright, async_playwright
from playwright.async_api import Error as PlaywrightError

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
# 페이지를 열기, 경로 목록이 뜨기, 경로를 모두 읽기를 기다리는 시간(밀리초).
# 창 4개로 시험했을 때 목록은 13초, 읽기는 11초 안에 끝났다. 읽기는 경로마다 최대 3초씩 다시 누른다
OPEN_TIMEOUT_MS = 30_000
LIST_TIMEOUT_MS = 30_000
READ_TIMEOUT_MS = 30_000
POLL_MS = 200
# 페이지가 멈춰도 끝없이 기다리지 않게 하는 구간 하나의 전체 제한 시간과, 브라우저 연결을 끊는 제한 시간(초)
READ_LIMIT_SECONDS = 100
DISCONNECT_LIMIT_SECONDS = 30

LIST_SHOWN = "() => document.querySelector('[role][data-trip-index]')"

# 경로마다 화면 글을 줄 단위로 읽어 window.routeRows에 담는다.
# - 승차 역, 요금, 걷는 시간은 선택한 경로에만 나오므로 위에서부터 하나씩 눌러 읽는다. 처음부터 선택된 경로를 또 누르면
#   상세 화면으로 넘어가 목록이 사라지므로, 선택되지 않은 경로(role이 link가 아닌 것)만 누른다
# - 구글맵이 누르기를 가끔 무시해서, 선택되지 않으면 1초마다 다시 누른다(최대 3초)
# - 버스·지하철 같은 교통수단 종류는 아이콘에만 있어 아이콘의 설명 글을 읽는다
READ_ROUTES = r"""() => {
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

  (async () => {
    const rows = [];
    for (const row of document.querySelectorAll('[role][data-trip-index]')) {
      await select(row);
      rows.push(linesOf(row));
    }
    const day = [...document.querySelectorAll('button')].map(b => b.innerText.trim()).find(t => /^\d+월 \d+일 \(.\)$/.test(t));
    const time = document.querySelector('input[name="transit-time"]').value;
    window.routeRows = { departure: `${day} ${time}`, rows };
  })().catch(error => { window.routeRows = { error: String(error) }; });
}"""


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
    # 도보는 빼고, 기차·지하철은 노선 이름만, 버스·트램 등 그 밖의 교통수단은 종류를 남긴다
    parts = []
    for step in steps.split(" 다음 "):
        names = []
        # 같은 구간에 탈 수 있는 노선이 여럿이면 "또는"으로 이어져 있다
        for choice in step.split(" 또는 "):
            kind, _, name = choice.partition(" ")
            if kind != "도보":
                names.append(name if kind in ("기차", "지하철") else choice)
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


def parse_routes(result: dict[str, Any], departure_at: datetime) -> list[TransitRoute]:
    """READ_ROUTES가 읽은 결과를 경로 목록으로 바꾼다. 읽다가 오류가 났거나 화면의 출발 일시가 요청과 다르면 ValueError."""
    if "error" in result:
        raise ValueError(f"페이지를 읽는 중 오류: {result['error']}")

    requested_at = departure_at.astimezone(JAPAN)
    half = "오전" if requested_at.hour < 12 else "오후"
    expected = (
        f"{requested_at.month}월 {requested_at.day}일 ({WEEKDAYS[requested_at.weekday()]}) "
        f"{half} {requested_at.hour % 12 or 12}:{requested_at:%M}"
    )
    # 주소 형식이 바뀌면 구글맵은 오류 없이 오늘 날짜로 연다
    if result["departure"] != expected:
        raise ValueError(f"화면의 출발 일시가 요청과 다릅니다: {result['departure']!r} (요청 {expected!r})")

    return [_route(lines, requested_at) for lines in result["rows"]]


class _LoopThread:
    """Playwright를 돌리는 이벤트 루프 하나를 따로 만든 스레드에서 돌린다. 다른 스레드는 run으로 일을 맡긴다."""

    def __init__(self):
        # Windows에서 `uvicorn --reload`는 Selector 루프를 쓰게 하는데, Playwright는 Proactor 루프에서만 뜬다
        self._loop = asyncio.ProactorEventLoop() if sys.platform == "win32" else asyncio.new_event_loop()
        self._thread = Thread(target=self._loop.run_forever, name="maps-browser", daemon=True)
        self._thread.start()

    def run(self, coroutine: Coroutine[Any, Any, Any]) -> Any:
        return asyncio.run_coroutine_threadsafe(coroutine, self._loop).result()

    def close(self) -> None:
        self._loop.call_soon_threadsafe(self._loop.stop)
        self._thread.join()
        self._loop.close()


class _RentedBrowser:
    """빌린 브라우저와 거기에 연결한 Playwright. 만들 때 빌리고 close에서 돌려준다."""

    def __init__(self, api_key: str):
        self._client = BrowserUse(api_key=api_key)
        # 프록시를 켜 두면(기본값: 미국 가정용 IP) 통신료가 25배가 된다
        session = self._client.browsers.create(proxy_country_code=None, timeout=RENT_TIMEOUT_MINUTES)
        logger.info("[브라우저 빌림] %s", session.id)
        self._session_id = session.id
        self._playwright: Playwright | None = None
        self._browser: Browser | None = None
        self._loop = _LoopThread()
        try:
            self._loop.run(self._connect(session.cdp_url))
        except BaseException:
            self.close()
            raise

    async def _connect(self, cdp_url: str) -> None:
        self._open_lock = asyncio.Lock()
        self._playwright = await async_playwright().start()
        self._browser = await self._playwright.chromium.connect_over_cdp(cdp_url)
        self._cdp = await self._browser.new_browser_cdp_session()

    def run(self, coroutine: Coroutine[Any, Any, Any]) -> Any:
        return self._loop.run(coroutine)

    def is_connected(self) -> bool:
        return self._browser.is_connected()

    async def new_page(self) -> Page:
        # 탭으로 열면 하나만 보이고 나머지는 가려져 크롬이 느리게 돌리므로 창으로 연다. 열린 창을 헷갈리지 않게 하나씩 연다
        async with self._open_lock:
            async with self._browser.contexts[0].expect_page() as opened:
                await self._cdp.send("Target.createTarget", {"url": "about:blank", "newWindow": True})
            return await opened.value

    def close(self) -> None:
        # 연결이 이미 끊겼거나 닫지 못해도 시간표 결과는 그대로 쓴다
        try:
            self._loop.run(self._disconnect())
        except (PlaywrightError, TimeoutError) as error:
            logger.warning("[브라우저 연결 끊기 실패]\n%s", error)
        finally:
            self._loop.close()
            self._stop_session()
            self._client.close()

    async def _disconnect(self) -> None:
        async with asyncio.timeout(DISCONNECT_LIMIT_SECONDS):
            if self._browser is not None:
                await self._browser.close()
            if self._playwright is not None:
                await self._playwright.stop()

    def _stop_session(self) -> None:
        # 닫지 못한 브라우저는 제한 시간이 지나면 저절로 닫힌다
        try:
            self._client.browsers.stop(self._session_id)
        except (BrowserUseError, httpx.TransportError) as error:
            logger.warning(
                "[브라우저 닫기 실패] %s (%d분 안에 저절로 닫힘)\n%s", self._session_id, RENT_TIMEOUT_MINUTES, error,
            )
        else:
            logger.info("[브라우저 닫음] %s", self._session_id)


class MapsWindow:
    """빌린 브라우저의 창 하나. 주소만 바꿔 가며 여러 구간을 차례로 읽는다."""

    def __init__(self, browser: _RentedBrowser, page: Page, on_close: Callable[[], None]):
        self._browser = browser
        self._page = page
        self._on_close = on_close

    def read(self, url: str) -> dict[str, Any]:
        """주소를 열고 화면의 출발 일시와 경로마다 읽은 글을 돌려준다. 제한 시간을 넘기면 TimeoutError나 PlaywrightError."""
        return self._browser.run(self._read(url))

    async def _read(self, url: str) -> dict[str, Any]:
        async with asyncio.timeout(READ_LIMIT_SECONDS):
            await self._page.goto(url, wait_until="commit", timeout=OPEN_TIMEOUT_MS)
            await self._page.wait_for_function(LIST_SHOWN, timeout=LIST_TIMEOUT_MS, polling=POLL_MS)
            await self._page.evaluate(READ_ROUTES)
            await self._page.wait_for_function("() => window.routeRows", timeout=READ_TIMEOUT_MS, polling=POLL_MS)
            return await self._page.evaluate("() => window.routeRows")

    def is_connected(self) -> bool:
        return self._browser.is_connected()

    def close(self) -> None:
        # 다 쓴 창을 열어 두면 지도를 계속 그려 다른 창이 느려진다. 닫지 못해도 브라우저와 함께 닫힌다
        try:
            self._browser.run(self._page.close())
        except PlaywrightError as error:
            logger.warning("[창 닫기 실패]\n%s", error)
        finally:
            self._on_close()


class MapsBrowser:
    """빌린 브라우저 하나를 여러 날짜가 함께 쓰게 한다. 처음 창을 열 때 빌리고 close에서 돌려준다."""

    def __init__(self, api_key: str):
        self._api_key = api_key
        self._rent_lock = Lock()
        self._windows = Semaphore(MAX_WINDOWS)
        self._rented: _RentedBrowser | None = None

    def open_window(self) -> MapsWindow:
        """창을 하나 연다. 이미 최대로 열려 있으면 하나가 닫힐 때까지 기다린다."""
        self._windows.acquire()
        try:
            with self._rent_lock:
                if self._rented is None:
                    self._rented = _RentedBrowser(self._api_key)
            page = self._rented.run(self._rented.new_page())
        except BaseException:
            self._windows.release()
            raise
        return MapsWindow(self._rented, page, self._windows.release)

    def close(self) -> None:
        if self._rented is not None:
            self._rented.close()
