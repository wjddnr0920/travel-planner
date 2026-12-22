"""장소 영업시간 서비스(가짜 Google·메모리 표 사용)."""

import requests

from backend.services.place_opening_hours import PlaceOpeningHoursService

CLOSED_MONDAY = {"weekdayDescriptions": ["월요일: 휴무"]}
ALWAYS_OPEN = {"weekdayDescriptions": ["월요일: 24시간 영업"]}


class FakeHoursClient:
    """GooglePlacesClient 대신 쓰는 가짜. 장소별로 정한 영업시간을 돌려주고 조회한 장소 ID를 기록한다. None이면 연결 오류를 낸다."""

    def __init__(self, hours: dict[str, dict | None]):
        self.hours = hours
        self.lookups: list[str] = []

    def get_regular_opening_hours(self, place_id: str) -> dict:
        self.lookups.append(place_id)
        if self.hours[place_id] is None:
            raise requests.ConnectionError("연결 실패")
        return self.hours[place_id]


class FakeHoursTable:
    """PlaceOpeningHoursRepository 대신 쓰는 메모리 표. 읽은 횟수를 센다."""

    def __init__(self, rows: dict[str, dict] | None = None):
        self.rows = dict(rows or {})
        self.reads = 0

    def find(self, place_ids: list[str]) -> dict[str, dict]:
        self.reads += 1
        return {place_id: self.rows[place_id] for place_id in place_ids if place_id in self.rows}

    def save(self, hours_by_place: dict[str, dict]) -> None:
        self.rows.update(hours_by_place)


def test_only_places_not_in_table_are_looked_up_and_saved():
    # 다른 여행에서 조회한 pid-known, 처음 보는 미술관, 영업시간이 없는 거리
    client = FakeHoursClient({"pid-museum": CLOSED_MONDAY, "pid-street": {}})
    table = FakeHoursTable({"pid-known": ALWAYS_OPEN})
    service = PlaceOpeningHoursService(client, table)
    place_ids = ["pid-known", "pid-museum", "pid-street"]

    first = service.look_up(place_ids)

    assert first == {"pid-known": ALWAYS_OPEN, "pid-museum": CLOSED_MONDAY, "pid-street": {}}
    assert sorted(client.lookups) == ["pid-museum", "pid-street"]
    assert table.rows == first

    # 다음 여행은 영업시간이 없는 거리까지 표에서 읽고 Google에 묻지 않는다
    assert service.look_up(place_ids) == first
    assert len(client.lookups) == 2


def test_failed_place_is_none_and_looked_up_again_next_time():
    client = FakeHoursClient({"pid-a": None, "pid-b": CLOSED_MONDAY})
    table = FakeHoursTable()
    service = PlaceOpeningHoursService(client, table)

    # 한 곳을 조회하지 못해도 나머지는 저장한다
    assert service.look_up(["pid-a", "pid-b"]) == {"pid-a": None, "pid-b": CLOSED_MONDAY}
    assert table.rows == {"pid-b": CLOSED_MONDAY}

    client.hours["pid-a"] = ALWAYS_OPEN
    client.lookups.clear()
    assert service.look_up(["pid-a", "pid-b"]) == {"pid-a": ALWAYS_OPEN, "pid-b": CLOSED_MONDAY}
    assert client.lookups == ["pid-a"]


def test_stored_reads_only_table():
    client, table = FakeHoursClient({}), FakeHoursTable({"pid-known": ALWAYS_OPEN})
    service = PlaceOpeningHoursService(client, table)

    assert service.stored(["pid-known", "pid-new"]) == {"pid-known": ALWAYS_OPEN}
    # 볼 장소가 없으면 표도 읽지 않는다
    assert service.stored([]) == {}
    assert (table.reads, client.lookups) == (1, [])
