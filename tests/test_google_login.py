"""구글 로그인: 구글로 보내는 주소, 돌아온 결과 확인, 화면이 결과를 가져가는 것(실제 구글에는 닿지 않는다)."""

import base64
import hashlib
import logging
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from fastapi.testclient import TestClient

from backend.api import google_login
from backend.api.app import create_app
from backend.api.google_login import ATTEMPT_COOKIE, RESULT_COOKIE, GoogleLogin, GoogleLoginError

SITE = "https://plate.example"


class FakeGoogle(GoogleLogin):
    """구글에 보내지 않고 ID 토큰을 준다. 받은 코드와 코드 확인 값을 적어 둔다."""

    def __init__(self, error: GoogleLoginError | None = None):
        super().__init__("client-id", "client-secret", SITE)
        self.error = error
        self.exchanged: list[tuple[str, str]] = []

    def exchange_code(self, code: str, code_verifier: str) -> str:
        self.exchanged.append((code, code_verifier))
        if self.error:
            raise self.error
        return "id-token"


def make_client(login: GoogleLogin | None) -> TestClient:
    app = create_app()
    app.state.google_login = login
    # 쿠키를 https에만 보내므로(Secure) 사이트 주소로 부르고, 구글로 가는 이동은 따라가지 않는다
    return TestClient(app, base_url=SITE, follow_redirects=False)


def start(client: TestClient, return_to: str = "/trips/new/places") -> dict[str, str]:
    """로그인을 시작하고 구글에 보낸 값을 돌려준다"""
    response = client.get("/api/v2/auth/google/start", params={"return_to": return_to})
    assert response.status_code == 302
    return {name: values[0] for name, values in parse_qs(urlsplit(response.headers["location"]).query).items()}


def come_back(client: TestClient, **params: str) -> str:
    """구글에서 돌아온 것처럼 부르고 돌려보내는 주소를 준다"""
    response = client.get("/api/v2/auth/google/callback", params=params)
    assert response.status_code == 302
    return response.headers["location"]


def take_result(client: TestClient) -> dict:
    return client.post("/api/v2/auth/google/result").json()


def test_start_sends_to_google_with_this_login_values():
    client = make_client(FakeGoogle())
    response = client.get("/api/v2/auth/google/start", params={"return_to": "/my-trips"})
    url = urlsplit(response.headers["location"])
    query = {name: values[0] for name, values in parse_qs(url.query).items()}

    assert f"{url.scheme}://{url.netloc}{url.path}" == google_login.AUTHORIZE_URL
    assert query["client_id"] == "client-id"
    assert query["redirect_uri"] == f"{SITE}/api/v2/auth/google/callback"
    assert (query["response_type"], query["scope"]) == ("code", "openid email profile")
    assert query["code_challenge_method"] == "S256"
    assert len(query["state"]) >= 43
    cookie = response.headers["set-cookie"]
    assert cookie.startswith(f"{ATTEMPT_COOKIE}=")
    for attribute in ("HttpOnly", "Secure", "SameSite=lax", "Path=/api/v2/auth/google"):
        assert attribute in cookie
    # 로그인 값이 담긴 응답은 저장해 두지 않는다
    assert response.headers["cache-control"] == "no-store"


def test_start_makes_new_values_every_time():
    client = make_client(FakeGoogle())
    first, second = start(client), start(client)

    for name in ("state", "nonce", "code_challenge"):
        assert first[name] != second[name]


def test_login_returns_id_token_and_matching_nonce():
    google = FakeGoogle()
    client = make_client(google)
    sent = start(client, return_to="/trips/new/places?browse=restaurants")

    location = come_back(client, state=sent["state"], code="google-code")
    result = take_result(client)

    assert location == "/trips/new/places?browse=restaurants"
    assert result["status"] == "ok"
    assert result["id_token"] == "id-token"
    # 구글에는 nonce의 해시를 보냈고, 화면에는 원래 값을 준다(Supabase가 둘을 맞춰 본다)
    assert hashlib.sha256(result["nonce"].encode()).hexdigest() == sent["nonce"]
    [(code, verifier)] = google.exchanged
    assert code == "google-code"
    # 구글에 보낸 확인 값(해시)의 원래 값으로 코드를 바꾼다
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    assert challenge == sent["code_challenge"]


def test_result_is_taken_once():
    client = make_client(FakeGoogle())
    sent = start(client)
    come_back(client, state=sent["state"], code="google-code")

    response = client.post("/api/v2/auth/google/result")

    assert response.json()["status"] == "ok"
    assert response.headers["cache-control"] == "no-store"
    assert take_result(client) == {"status": "none", "id_token": None, "nonce": None}


def test_result_cookie_is_kept_from_other_sites():
    client = make_client(FakeGoogle())
    sent = start(client)
    response = client.get("/api/v2/auth/google/callback", params={"state": sent["state"], "code": "google-code"})

    cookie = next(value for value in response.headers.get_list("set-cookie") if value.startswith(f"{RESULT_COOKIE}="))
    for attribute in ("HttpOnly", "Secure", "SameSite=strict", "Path=/api/v2/auth/google"):
        assert attribute in cookie


def test_other_login_result_is_rejected():
    google = FakeGoogle()
    client = make_client(google)
    start(client, return_to="/my-trips")

    assert come_back(client, state="other-state", code="google-code") == "/my-trips"
    assert take_result(client)["status"] == "failed"
    # 남의 로그인 결과로는 구글에 묻지도 않는다
    assert google.exchanged == []


def test_result_without_start_goes_home():
    google = FakeGoogle()
    client = make_client(google)

    assert come_back(client, state="state", code="google-code") == "/"
    assert take_result(client)["status"] == "failed"
    assert google.exchanged == []


def test_state_is_used_once():
    google = FakeGoogle()
    client = make_client(google)
    sent = start(client)
    come_back(client, state=sent["state"], code="google-code")

    come_back(client, state=sent["state"], code="google-code")

    assert take_result(client)["status"] == "failed"
    assert len(google.exchanged) == 1


def test_cancel_on_google_screen():
    google = FakeGoogle()
    client = make_client(google)
    sent = start(client, return_to="/trip-info")

    assert come_back(client, state=sent["state"], error="access_denied") == "/trip-info"
    assert take_result(client)["status"] == "cancelled"
    assert google.exchanged == []


@pytest.mark.parametrize("params", [{"error": "temporarily_unavailable"}, {"code": "google-code"}])
def test_google_failure_is_reported(params, caplog):
    client = make_client(FakeGoogle(error=GoogleLoginError("400 invalid_grant")))
    sent = start(client)

    with caplog.at_level(logging.WARNING):
        come_back(client, state=sent["state"], **params)

    assert take_result(client)["status"] == "failed"
    assert "구글 로그인 실패" in caplog.text
    # 로그에 로그인 코드를 남기지 않는다
    assert "google-code" not in caplog.text


@pytest.mark.parametrize(
    "outside",
    ["https://evil.example/", "//evil.example", "/\\evil.example", "/\t/evil.example", "trips", ""],
)
def test_return_address_stays_inside_site(outside):
    client = make_client(FakeGoogle())
    sent = start(client, return_to=outside)

    assert come_back(client, state=sent["state"], code="google-code") == "/"


def test_start_without_settings_tells_what_is_missing():
    client = make_client(None)

    with pytest.raises(RuntimeError, match="GOOGLE_CLIENT_SECRET"):
        client.get("/api/v2/auth/google/start")


def test_exchange_code_sends_secret_and_verifier(monkeypatch):
    sent = {}

    def post(url, data, timeout):
        sent.update(url=url, data=data)
        response = requests.Response()
        response.status_code = 200
        response._content = b'{"id_token": "id-token", "access_token": "unused"}'
        return response

    monkeypatch.setattr(google_login.requests, "post", post)

    assert GoogleLogin("client-id", "client-secret", f"{SITE}/").exchange_code("google-code", "verifier") == "id-token"
    assert sent["url"] == google_login.TOKEN_URL
    assert sent["data"] == {
        "client_id": "client-id",
        "client_secret": "client-secret",
        "code": "google-code",
        "code_verifier": "verifier",
        "grant_type": "authorization_code",
        # 주소 끝의 /는 빼고 붙인다
        "redirect_uri": f"{SITE}/api/v2/auth/google/callback",
    }


def test_exchange_code_hides_everything_but_error_kind(monkeypatch):
    def post(url, data, timeout):
        response = requests.Response()
        response.status_code = 400
        response._content = b'{"error": "invalid_grant", "error_description": "Bad Request"}'
        return response

    monkeypatch.setattr(google_login.requests, "post", post)

    with pytest.raises(GoogleLoginError, match="^400 invalid_grant$"):
        GoogleLogin("client-id", "client-secret", SITE).exchange_code("google-code", "verifier")


@pytest.mark.parametrize("error", [requests.ConnectionError("reset"), requests.Timeout("slow")])
def test_exchange_code_connection_failure(monkeypatch, error):
    def post(url, data, timeout):
        raise error

    monkeypatch.setattr(google_login.requests, "post", post)

    with pytest.raises(GoogleLoginError):
        GoogleLogin("client-id", "client-secret", SITE).exchange_code("google-code", "verifier")
