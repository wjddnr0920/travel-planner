"""빌린 브라우저로 대중교통 구간을 조회한다.

시간표 단계 하나가 브라우저 하나를 함께 쓰고, 날짜마다 창을 하나 열어 그날 구간을 순서대로 읽는다.
브라우저는 처음 조회할 때 빌리므로, 모든 구간이 교통 구간 캐시에 있으면 빌리지 않는다. 단계가 끝나면 닫는다.
구간을 3번 읽지 못하면 직선거리로 이동 시간을 추정한다. 브라우저를 빌리지 못하거나 연결이 끊기면 오류를 그대로 내 그날을 실패로 남긴다.
구글맵에 대중교통 경로가 없는 구간은 읽지 못한 것이 아니므로, 같은 화면에 나온 자동차 시간을 택시 시간으로 쓴다.
여행 날짜가 멀어 시간표가 아직 없으면 다니는 구간도 경로가 없다고 나오므로, 요일이 같은 가장 가까운 날짜로 한 번 더 열어
경로가 있으면 그 시간표를 쓴다.
구글이 로봇 확인 화면을 띄우거나 첫 조회에서 페이지가 뜨지 않으면 브라우저를 새로 빌려 이어서 읽고, 새 브라우저에서도 읽지 못하면
남은 구간은 조회하지 않고 추정한다.
구글맵 조회는 처음 한 번을 혼자 하고, 그 조회가 끝나면 다른 날도 조회를 시작한다. 로봇 확인 화면이 첫 단독 조회부터 뜨는지,
여러 날을 함께 조회한 직후에 뜨는지, 여러 구간을 조회한 뒤에 뜨는지 로그로 가리려는 것이다.
"""

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from threading import Event, Lock
from time import sleep

from backend.models.routes import RoutePlace
from backend.models.schedule import TransitResult, TransitRoute
from backend.services.google_maps import (
    JAPAN,
    BrowserCommandError,
    GoogleBlockedError,
    MapsBrowser,
    MapsWindow,
    build_map_url,
    parse_drive_minutes,
    parse_routes,
)
from backend.services.transit import estimate_transit

logger = logging.getLogger(__name__)

# 구간을 읽는 최대 시도 횟수와 재시도 간격(초)
MAX_LOOKUP_ATTEMPTS = 3
RETRY_DELAY_SECONDS = 2

ONE_WEEK = timedelta(weeks=1)


def japan_now() -> datetime:
    return datetime.now(JAPAN)


def nearest_same_weekday(departure_at: datetime, now: datetime) -> datetime:
    """요일과 시각이 같은 가장 가까운 앞날(지금부터 일주일 안). 이미 일주일 안이면 그대로다."""
    return departure_at - (departure_at - now) // ONE_WEEK * ONE_WEEK


def pick_route(routes: list[TransitRoute], departure_at: datetime) -> TransitRoute:
    """요청 시각 이후에 출발하는 경로 중 가장 일찍 도착하는 경로를 고른다."""
    leaving = [route for route in routes if route.departure_at >= departure_at]
    if not leaving:
        raise ValueError("요청 시각 이후에 출발하는 경로가 없습니다.")
    return min(leaving, key=lambda route: route.arrival_at)


def taxi_transit(
    origin: RoutePlace, destination: RoutePlace, departure_at: datetime, drive_minutes: int | None,
) -> TransitResult:
    """대중교통 경로가 없는 구간의 이동. 자동차 시간을 택시 시간으로 쓰고, 그 시간도 없으면(도로가 없는 섬 등) 직선거리로 추정한다."""
    logger.info("[대중교통 경로 없음] %s → %s", origin.place_name, destination.place_name)
    if drive_minutes is None:
        return estimate_transit(origin, destination, departure_at).model_copy(update={"no_transit": True})

    return TransitResult(
        success=True,
        departure_at=departure_at,
        arrival_at=departure_at + timedelta(minutes=drive_minutes),
        route_summary="택시 기준",
        no_transit=True,
    )


class _FirstLookup:
    """시간표 단계의 첫 구글맵 조회를 혼자 하게 한다. 다른 날은 그 조회가 끝난 뒤 조회한다."""

    def __init__(self):
        self._lock = Lock()
        self._started = False
        self._finished = Event()

    @contextmanager
    def turn(self) -> Iterator[bool]:
        """첫 조회면 True를 준다. 다른 조회는 첫 조회가 끝날 때까지 기다렸다 False를 받는다."""
        with self._lock:
            first = not self._started
            self._started = True
        if not first:
            self._finished.wait()
            yield False
            return

        # 첫 조회가 읽었든 못 읽었든 끝나면 다른 날을 들여보낸다
        try:
            yield True
        finally:
            self._finished.set()


class MapsTransitProvider:
    def __init__(self, api_key: str | None):
        if not api_key:
            raise RuntimeError("BROWSER_USE_API_KEY 환경 변수가 설정되지 않았습니다.")

        self._api_key = api_key

    @contextmanager
    def open_session(self) -> Iterator["MapsTransitSession"]:
        """시간표 단계 하나 동안 쓸 조회를 연다. 끝나면 빌린 브라우저를 닫는다."""
        session = MapsTransitSession(MapsBrowser(self._api_key))
        try:
            yield session
        finally:
            session.close()


class MapsTransitSession:
    """시간표 단계 하나의 조회. 날짜별 스레드가 함께 쓴다."""

    def __init__(self, browser: MapsBrowser):
        self._browser = browser
        # 조회한 구간마다 읽었으면 True
        self._read_legs: list[bool] = []
        self._first_lookup = _FirstLookup()

    @contextmanager
    def open_day(self) -> Iterator["MapsTransitDay"]:
        """하루치 구간을 순서대로 조회할 창을 연다. 끝나면 닫는다."""
        day = MapsTransitDay(self._browser, self._read_legs, self._first_lookup)
        try:
            yield day
        finally:
            day.close()

    def close(self) -> None:
        # 한 구간도 읽지 못했으면 우연한 실패보다 구글맵이 바뀌었을 가능성이 크다
        if self._read_legs and not any(self._read_legs):
            logger.error(
                "[구글맵 조회 실패] 구간 %d개를 하나도 읽지 못했습니다. 구글맵의 주소 형식이나 화면 구조가 바뀐 것 같습니다. "
                ".env에 TRANSIT_LOOKUP=agent를 적고 서버를 다시 켜면 에이전트 조회로 바뀝니다.",
                len(self._read_legs),
            )
        self._browser.close()


class MapsTransitDay:
    """하루치 구간을 창 하나에서 순서대로 조회한다. 창은 처음 조회할 때 연다."""

    def __init__(self, browser: MapsBrowser, read_legs: list[bool], first_lookup: _FirstLookup):
        self._browser = browser
        self._read_legs = read_legs
        self._first_lookup = first_lookup
        self._window: MapsWindow | None = None

    def lookup(self, origin: RoutePlace, destination: RoutePlace, departure_at: datetime) -> TransitResult:
        """가장 일찍 도착하는 경로를 고르고, 읽은 경로 전체도 결과에 남긴다.

        대중교통 경로가 없는 구간이면 택시 시간을 쓰고, 3번 읽지 못하면 직선거리로 추정한다.
        """
        url = build_map_url(origin, destination, departure_at)
        if url is None:
            logger.warning("[장소 번호 없음] %s → %s", origin.place_name, destination.place_name)
            return estimate_transit(origin, destination, departure_at)

        with self._first_lookup.turn() as first:
            return self._read(url, origin, destination, departure_at, first)

    def _read(
        self, url: str, origin: RoutePlace, destination: RoutePlace, departure_at: datetime, first: bool,
    ) -> TransitResult:
        # 새로 빌린 브라우저에서도 읽지 못했으면 남은 구간은 묻지 않는다
        if self._browser.blocked:
            return estimate_transit(origin, destination, departure_at)

        if self._window is None:
            self._window = self._browser.open_window()

        for attempt in range(1, MAX_LOOKUP_ATTEMPTS + 1):
            try:
                result = self._read_screen(url, origin, destination, departure_at)

            # 같은 브라우저로는 다시 열어도 막히므로 새로 빌린 브라우저에 창을 다시 열어 읽는다.
            # 이렇게 추정한 구간은 구글맵이 바뀐 탓이 아니므로 읽은 기록(read_legs)에 넣지 않는다
            except GoogleBlockedError as error:
                logger.warning("[구글 로봇 확인] %s → %s\n%s", origin.place_name, destination.place_name, error)
                if not self._move_to_new_browser():
                    return estimate_transit(origin, destination, departure_at)
                continue

            # 페이지가 늦거나 열리지 않은 경우와 화면 글의 형식이 다른 경우만 다시 읽는다.
            # 빌린 브라우저와 연결이 끊긴 오류(ConnectionClosed)는 다시 열어도 읽을 수 없어 그대로 낸다
            except (BrowserCommandError, TimeoutError, ValueError) as error:
                logger.warning(
                    "[조회 실패 %d/%d] %s → %s\n%s",
                    attempt, MAX_LOOKUP_ATTEMPTS, origin.place_name, destination.place_name, error,
                )
                # 첫 조회에서 페이지가 뜨지 않았으면(시간 초과, 주소 열기 실패) 새로 빌린 브라우저에서 다시 읽는다.
                # 화면은 떴는데 경로가 맞지 않은 것(ValueError)은 새 브라우저에서도 같으므로 지금처럼 다시 읽는다
                if first and not isinstance(error, ValueError):
                    if not self._move_to_new_browser():
                        # 두 브라우저 모두 페이지가 뜨지 않았으면 구글맵이 바뀌었을 수도 있어 읽지 못한 구간으로 센다
                        self._read_legs.append(False)
                        return estimate_transit(origin, destination, departure_at)
                    continue
                if attempt < MAX_LOOKUP_ATTEMPTS:
                    sleep(RETRY_DELAY_SECONDS)
                continue

            self._read_legs.append(True)
            return result

        self._read_legs.append(False)
        return estimate_transit(origin, destination, departure_at)

    def _read_screen(
        self, url: str, origin: RoutePlace, destination: RoutePlace, departure_at: datetime,
    ) -> TransitResult:
        """화면을 읽어 가장 일찍 도착하는 경로를 고른다. 대중교통 경로가 없는 구간이면 택시 시간을 쓴다."""
        screen = self._window.read(url)
        routes = parse_routes(screen, departure_at)

        # 먼 날짜는 시간표가 아직 없어 다니는 구간도 경로가 없다고 나온다(2026년 12월에 13주 뒤는 있었고 47주 뒤는 없었다).
        # 요일과 시각이 같은 가장 가까운 날짜에도 경로가 없어야 대중교통이 없는 구간으로 본다
        nearest = nearest_same_weekday(departure_at, japan_now())
        uses_current_timetable = screen["no_routes"] and nearest != departure_at
        if uses_current_timetable:
            screen = self._window.read(build_map_url(origin, destination, nearest))
            routes = parse_routes(screen, departure_at, opened_at=nearest)

        if screen["no_routes"]:
            return taxi_transit(origin, destination, departure_at, parse_drive_minutes(screen))

        route = pick_route(routes, departure_at)
        # 선택한 경로에는 늘 걷는 시간이 나온다. 없으면 선택하지 못해 요금도 읽지 못한 것이다
        if route.walk_minutes is None:
            logger.warning(
                "[요금 확인 실패] %s → %s: %s", origin.place_name, destination.place_name, route.route_summary,
            )
        return TransitResult(
            success=True,
            departure_at=route.departure_at,
            arrival_at=route.arrival_at,
            route_summary=route.route_summary,
            fare_yen=route.fare_yen,
            routes=routes,
            uses_current_timetable=uses_current_timetable,
        )

    def _move_to_new_browser(self) -> bool:
        """새로 빌린 브라우저에 창을 다시 연다. 더 빌릴 수 없으면 False."""
        if not self._browser.renew(self._window):
            return False
        self._window.close()
        self._window = self._browser.open_window()
        return True

    def close(self) -> None:
        if self._window is not None:
            self._window.close()
