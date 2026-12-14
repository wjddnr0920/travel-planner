"""로그인 확인: 임시 ES256 키로 서명한 토큰으로 /api/v2/me를 부른다(실제 Supabase에는 닿지 않는다)."""

import time
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.api.auth import INVALID_TOKEN_ERROR, KEY_FETCH_ERROR, LOGIN_REQUIRED_ERROR, TokenVerifier

ISSUER = "https://example.supabase.co/auth/v1"
SIGNING_KEY = ec.generate_private_key(ec.SECP256R1())
USER_ID = uuid4()


def make_token(key=SIGNING_KEY, **overrides) -> str:
    # Supabase가 발급하는 로그인 토큰과 같은 모양(구글 계정 정보는 user_metadata에 담긴다)
    now = int(time.time())
    claims = {
        "sub": str(USER_ID),
        "aud": "authenticated",
        "iss": ISSUER,
        "iat": now,
        "exp": now + 3600,
        "email": "traveler@example.com",
        "user_metadata": {"full_name": "여행자", "avatar_url": "https://example.com/photo.png"},
    }
    claims.update(overrides)
    return jwt.encode(claims, key, algorithm="ES256", headers={"kid": "test-key"})


@pytest.fixture
def client():
    # 실제 공개 키(JWKS) 대신 임시 키의 공개 키로 확인한다
    app = create_app()
    app.state.token_verifier = TokenVerifier(ISSUER, lambda token: SIGNING_KEY.public_key())
    return TestClient(app)


def me(client, header: str | None):
    return client.get("/api/v2/me", headers={"Authorization": header} if header else {})


def test_me_returns_user_from_token(client):
    response = me(client, f"Bearer {make_token()}")

    assert response.status_code == 200
    assert response.json() == {
        "id": str(USER_ID),
        "email": "traveler@example.com",
        "name": "여행자",
        "avatar_url": "https://example.com/photo.png",
    }


def test_me_requires_login(client):
    response = me(client, None)

    assert response.status_code == 401
    assert response.json()["detail"] == LOGIN_REQUIRED_ERROR


def test_me_rejects_other_scheme(client):
    response = me(client, f"Basic {make_token()}")

    assert response.status_code == 401
    assert response.json()["detail"] == LOGIN_REQUIRED_ERROR


@pytest.mark.parametrize(
    "token",
    [
        make_token(exp=int(time.time()) - 60),
        make_token(aud="anon"),
        make_token(iss="https://other.supabase.co/auth/v1"),
        make_token(key=ec.generate_private_key(ec.SECP256R1())),
        "not-a-token",
    ],
    ids=["expired", "other-audience", "other-issuer", "other-key", "malformed"],
)
def test_me_rejects_invalid_token(client, token):
    response = me(client, f"Bearer {token}")

    assert response.status_code == 401
    assert response.json()["detail"] == INVALID_TOKEN_ERROR


def test_key_fetch_failure_is_503():
    # 공개 키를 받지 못하면 사용자 탓이 아니므로 다시 시도하라고 알린다
    def unreachable(token: str):
        raise jwt.PyJWKClientConnectionError("JWKS 연결 실패")

    app = create_app()
    app.state.token_verifier = TokenVerifier(ISSUER, unreachable)
    response = TestClient(app).get("/api/v2/me", headers={"Authorization": f"Bearer {make_token()}"})

    assert response.status_code == 503
    assert response.json()["detail"] == KEY_FETCH_ERROR
