"""연결이 끊긴 요청 다시 보내기(연결을 끊는 로컬 서버에 실제 SDK와 requests를 연결해 확인)."""

import json
import logging
import socket
import struct
import threading

import httpx2
import pytest
import requests
from google.genai._interactions import APIConnectionError
from pydantic import BaseModel

import backend.services.google_places as google_places
from backend.services.connection_retry import retry_on_disconnect
from backend.services.google_places import GooglePlacesClient
from backend.services.llm import LlmFactory, invoke_validated
from backend.services.stay_time import StayTimeResearcher


class Answer(BaseModel):
    value: int


# 조회마다 구글이 돌려주는 응답(쓰는 칸만)과 그 응답을 받았을 때의 결과
INTERACTION = {
    "id": "v1_test",
    "object": "interaction",
    "status": "completed",
    "model": "gemini-4-hydrogen",
    "created": "2026-12-16T04:27:54Z",
    "updated": "2026-12-16T04:27:54Z",
    "steps": [{"type": "model_output", "content": [{"type": "text", "text": '{"minutes": 60, "reason": "안내"}'}]}],
}
GENERATED = {"candidates": [{"content": {"role": "model", "parts": [{"text": '{"value": 3}'}]}, "finishReason": "STOP"}]}
FOUND = {"places": [{"id": "ChIJ1", "displayName": {"text": "센소지"}, "formattedAddress": "도쿄"}]}
HOURS = {"regularOpeningHours": {"weekdayDescriptions": ["월요일: 24시간 영업"]}}


def ask_stay_time():
    return StayTimeResearcher("test").research(["질문"])[0].minutes


def ask_llm():
    model = LlmFactory("test").create("route_optimization").with_structured_output(Answer, method="json_schema")
    return invoke_validated(model, "질문", lambda answer: [], "동선 최적화").value


def search_place():
    return GooglePlacesClient("test").search_place("센소지")["place_name"]


def get_hours():
    return GooglePlacesClient("test").get_regular_opening_hours("ChIJ1")


LOOKUPS = [
    pytest.param(ask_stay_time, INTERACTION, 60, id="관람 시간 조사"),
    pytest.param(ask_llm, GENERATED, 3, id="LLM 단계"),
    pytest.param(search_place, FOUND, "센소지", id="장소 검색"),
    pytest.param(get_hours, HOURS, HOURS["regularOpeningHours"], id="영업시간 조회"),
]


class BreakingServer:
    """받은 요청마다 breaks에서 차례로 꺼낸 방식으로 연결을 끊고, 다 쓰면 answer를 돌려주는 로컬 서버.

    - handshake: 연결하자마자 강제로 끊기(https 주소로 부르면 TLS 연결을 맺는 도중이다)
    - reset: 요청을 다 받고 응답 대신 강제로 끊기
    - close: 요청을 다 받고 응답 없이 닫기
    - half: 응답 내용을 일부만 보내고 닫기
    """

    def __init__(self):
        self.breaks: list[str] = []
        self.answer: dict = {}
        self.status = "200 OK"
        self.received = 0
        self._socket = socket.create_server(("127.0.0.1", 0))
        self.address = "127.0.0.1:{}".format(self._socket.getsockname()[1])
        threading.Thread(target=self._accept, daemon=True).start()

    def close(self):
        self._socket.close()

    def _accept(self):
        while True:
            try:
                connection, _ = self._socket.accept()
            # 테스트가 끝나 서버를 닫음
            except OSError:
                return
            threading.Thread(target=self._serve, args=(connection,), daemon=True).start()

    def _serve(self, connection: socket.socket):
        how = self.breaks.pop(0) if self.breaks else "answer"
        self.received += 1

        with connection:
            if how == "handshake":
                connection.recv(1)
            else:
                self._read_request(connection)

            if how in ("handshake", "reset"):
                # 남은 데이터를 보내지 않고 바로 끊는다(받는 쪽에서는 WinError 10054, ECONNRESET)
                connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
            elif how != "close":
                body = json.dumps(self.answer, ensure_ascii=False).encode()
                head = (
                    f"HTTP/1.1 {self.status}\r\nContent-Type: application/json\r\n"
                    f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n"
                )
                connection.sendall(head.encode() + (body[: len(body) // 2] if how == "half" else body))

    def _read_request(self, connection: socket.socket):
        data = b""
        while b"\r\n\r\n" not in data:
            data += connection.recv(65536)
        head, _, body = data.partition(b"\r\n\r\n")
        length = next(
            (int(line.split(b":")[1]) for line in head.split(b"\r\n") if line.lower().startswith(b"content-length:")), 0,
        )
        while len(body) < length:
            body += connection.recv(65536)


@pytest.fixture
def server():
    server = BreakingServer()
    yield server
    server.close()


@pytest.fixture
def waits(monkeypatch):
    # 실제로 기다리지 않고 기다리려던 시간만 모은다(SDK가 스스로 다시 보낼 때 기다리는 시간도 함께 모인다)
    waits: list[float] = []
    monkeypatch.setattr("time.sleep", waits.append)
    return waits


def connect(monkeypatch, server: BreakingServer, scheme: str = "http"):
    # 구글 주소를 로컬 서버로 바꾼다
    base = f"{scheme}://{server.address}"
    monkeypatch.setenv("GOOGLE_GEMINI_BASE_URL", base)
    monkeypatch.setattr(google_places, "PLACES_TEXT_SEARCH_URL", f"{base}/v1/places:searchText")
    monkeypatch.setattr(google_places, "PLACE_DETAILS_URL", base + "/v1/places/{place_id}")


@pytest.mark.parametrize("how", ["reset", "close", "half"])
@pytest.mark.parametrize(("lookup", "answer", "expected"), LOOKUPS)
def test_gets_answer_after_connection_breaks(monkeypatch, server, waits, lookup, answer, expected, how):
    connect(monkeypatch, server)
    server.breaks = [how, how]
    server.answer = answer

    assert lookup() == expected
    assert server.received == 3


@pytest.mark.parametrize(("lookup", "answer", "expected"), LOOKUPS)
def test_gives_up_after_three_retries(monkeypatch, server, waits, lookup, answer, expected):
    connect(monkeypatch, server)
    server.breaks = ["reset"] * 10

    with pytest.raises((httpx2.ReadError, APIConnectionError, requests.ConnectionError)):
        lookup()
    assert server.received == 4


@pytest.mark.parametrize(
    ("lookup", "sent"),
    [
        pytest.param(ask_stay_time, 4, id="관람 시간 조사"),
        pytest.param(search_place, 4, id="장소 검색"),
        pytest.param(get_hours, 4, id="영업시간 조회"),
        # SDK가 스스로 모두 6번 보내므로 더 보내지 않는다
        pytest.param(ask_llm, 6, id="LLM 단계"),
    ],
)
def test_retries_when_connection_cannot_be_made(monkeypatch, server, waits, lookup, sent):
    connect(monkeypatch, server, scheme="https")
    server.breaks = ["handshake"] * 30

    with pytest.raises((httpx2.ConnectError, APIConnectionError, requests.ConnectionError)):
        lookup()
    assert server.received == sent


def test_does_not_resend_error_response(monkeypatch, server, waits):
    # 응답을 받았으면 오류 응답이라도 끊긴 것이 아니다
    connect(monkeypatch, server)
    server.status = "403 Forbidden"

    with pytest.raises(requests.HTTPError):
        get_hours()
    assert (server.received, waits) == (1, [])


def test_waits_longer_each_time_and_logs(waits, caplog):
    answers = [requests.ConnectionError("끊김"), requests.ConnectionError("끊김"), requests.ConnectionError("끊김"), "응답"]

    def send(place_id: str, timeout: int):
        assert (place_id, timeout) == ("ChIJ1", 30)
        answer = answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    with caplog.at_level(logging.WARNING, logger="backend.services.connection_retry"):
        assert retry_on_disconnect("영업시간 조회", send, "ChIJ1", timeout=30) == "응답"

    # 1초, 2초, 4초에서 절반까지 줄거나 늘어난다
    assert [base * 0.5 <= wait <= base * 1.5 for base, wait in zip((1, 2, 4), waits, strict=True)] == [True] * 3
    messages = [record.getMessage() for record in caplog.records]
    assert messages[0].startswith("[영업시간 조회 연결 끊김]")
    assert messages[2].endswith("뒤 다시 보냄(3/3): 끊김")
