"""구글 로그인(OAuth 2.0 인증 코드 방식).

화면의 [Google로 로그인]은 같은 화면에서 구글로 넘어갔다가 돌아온다.
1. start: 이번 로그인에만 쓰는 값(state·nonce·코드 확인 값)을 만들어 쿠키에 두고 구글로 보낸다.
2. callback: 돌아온 state가 쿠키와 같은지 보고, 받은 코드를 구글에서 ID 토큰으로 바꾼다. 결과를 쿠키에 담아 보던 화면으로 돌려보낸다.
3. result: 돌아온 화면이 결과를 한 번 가져가 Supabase 로그인에 쓴다.

두 쿠키는 이 주소들에만 보내고, 화면의 스크립트는 읽지 못한다. ID 토큰은 구글과의 연결로 직접 받으므로 여기서
서명을 확인하지 않는다(화면이 넘긴 토큰은 Supabase가 서명·클라이언트 ID·nonce를 확인한다).
"""

import base64
import hashlib
import json
import logging
import re
import secrets
from typing import Any, Literal
from urllib.parse import urlencode

import requests
from fastapi import APIRouter, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

logger = logging.getLogger(__name__)
router = APIRouter()

AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
# 구글에서 돌아오는 주소. 구글 클라이언트의 '승인된 리디렉션 URI'에 사이트 주소를 붙여 그대로 등록한다
CALLBACK_PATH = "/api/v2/auth/google/callback"
COOKIE_PATH = "/api/v2/auth/google"
# 구글에 다녀오는 동안 이번 로그인의 값을 둔다
ATTEMPT_COOKIE = "plate_google_attempt"
ATTEMPT_SECONDS = 600
# 돌아온 화면이 결과를 가져갈 때까지 둔다
RESULT_COOKIE = "plate_google_result"
RESULT_SECONDS = 60
TOKEN_TIMEOUT_SECONDS = 10

# 사이트 안의 주소. 다른 사이트로 보내는 링크로 쓰이지 않게, 브라우저가 다른 주소로 읽는 모양(//, /\, 제어 문자)은 뺀다
INSIDE_SITE = re.compile(r"/(?![/\\])[^\\\x00-\x1f]*")


class GoogleLoginError(Exception):
    """구글에서 ID 토큰을 받지 못함"""


class GoogleLogin:
    """이 서버의 구글 로그인 설정과, 코드를 ID 토큰으로 바꾸는 요청."""

    def __init__(self, client_id: str, client_secret: str, site_url: str):
        self.client_id = client_id
        self._client_secret = client_secret
        self.redirect_uri = f"{site_url.rstrip('/')}{CALLBACK_PATH}"

    def exchange_code(self, code: str, code_verifier: str) -> str:
        """구글이 준 코드를 ID 토큰으로 바꾼다. 코드는 한 번만 쓸 수 있어, 실패하면 다시 로그인한다."""
        try:
            response = requests.post(
                TOKEN_URL,
                data={
                    "client_id": self.client_id,
                    "client_secret": self._client_secret,
                    "code": code,
                    "code_verifier": code_verifier,
                    "grant_type": "authorization_code",
                    "redirect_uri": self.redirect_uri,
                },
                timeout=TOKEN_TIMEOUT_SECONDS,
            )
            body = response.json()
        except requests.RequestException as error:
            raise GoogleLoginError(type(error).__name__) from error
        if "id_token" not in body:
            # 구글의 오류 종류(invalid_client, invalid_grant, redirect_uri_mismatch 등)만 남긴다
            raise GoogleLoginError(f"{response.status_code} {body.get('error')}")
        return body["id_token"]


class GoogleLoginResult(BaseModel):
    """돌아온 화면이 가져가는 결과.

    ok면 Supabase 로그인에 쓸 ID 토큰과 nonce의 원래 값이 있다. cancelled는 구글 화면에서 취소한 것이고,
    none은 구글에 다녀온 결과가 없는 것이다(구글 화면에서 뒤로 가기로 돌아왔을 때).
    """

    status: Literal["ok", "cancelled", "failed", "none"]
    id_token: str | None = None
    nonce: str | None = None


def _encode(value: dict[str, Any]) -> str:
    return base64.urlsafe_b64encode(json.dumps(value).encode()).decode()


def _read_cookie(request: Request, name: str) -> dict[str, Any] | None:
    raw = request.cookies.get(name)
    return None if raw is None else json.loads(base64.urlsafe_b64decode(raw))


def _set_cookie(response: Response, name: str, value: dict[str, Any], seconds: int, same_site: Literal["lax", "strict"]):
    response.set_cookie(
        name, _encode(value), max_age=seconds, path=COOKIE_PATH, secure=True, httponly=True, samesite=same_site
    )


@router.get("/auth/google/start")
def start_google_login(request: Request, return_to: str = "/") -> RedirectResponse:
    """구글 계정을 고르는 화면으로 보낸다. 로그인하고 나면 return_to(보던 화면)로 돌아온다."""
    login: GoogleLogin | None = request.app.state.google_login
    if login is None:
        raise RuntimeError("GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SITE_URL 환경 변수가 설정되지 않았습니다.")
    state, nonce, code_verifier = (secrets.token_urlsafe(48) for _ in range(3))
    challenge = base64.urlsafe_b64encode(hashlib.sha256(code_verifier.encode()).digest()).rstrip(b"=").decode()
    query = urlencode(
        {
            "client_id": login.client_id,
            "redirect_uri": login.redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            # 구글에는 해시를 주고 Supabase에는 원래 값을 줘, 받은 토큰이 이번 로그인에서 나온 것인지 확인하게 한다
            "nonce": hashlib.sha256(nonce.encode()).hexdigest(),
            "code_challenge": challenge,
            "code_challenge_method": "S256",
            # 로그아웃하고 다시 로그인할 때 다른 계정을 고를 수 있게 늘 계정을 고르게 한다
            "prompt": "select_account",
        }
    )
    response = RedirectResponse(f"{AUTHORIZE_URL}?{query}", status_code=302, headers={"Cache-Control": "no-store"})
    attempt = {
        "state": state,
        "nonce": nonce,
        "code_verifier": code_verifier,
        "return_to": return_to if INSIDE_SITE.fullmatch(return_to) else "/",
    }
    # 구글에서 돌아오는 이동에도 쿠키가 따라오도록 lax로 둔다
    _set_cookie(response, ATTEMPT_COOKIE, attempt, ATTEMPT_SECONDS, "lax")
    return response


@router.get("/auth/google/callback")
def finish_google_login(request: Request, state: str = "", code: str = "", error: str = "") -> RedirectResponse:
    """구글에서 돌아온 로그인을 확인하고, 결과를 담아 보던 화면으로 돌려보낸다."""
    attempt = _read_cookie(request, ATTEMPT_COOKIE)
    # 다른 로그인의 결과이거나, 구글 화면에서 오래 머물러 이번 로그인의 값이 사라졌다
    if attempt is None or attempt["state"] != state:
        logger.warning("[구글 로그인 실패] 시작한 로그인의 결과가 아님")
        result = GoogleLoginResult(status="failed")
    elif error == "access_denied":
        result = GoogleLoginResult(status="cancelled")
    elif error:
        logger.warning("[구글 로그인 실패] 구글 화면 오류: %r", error)
        result = GoogleLoginResult(status="failed")
    else:
        try:
            id_token = request.app.state.google_login.exchange_code(code, attempt["code_verifier"])
            result = GoogleLoginResult(status="ok", id_token=id_token, nonce=attempt["nonce"])
        except GoogleLoginError as login_error:
            logger.warning("[구글 로그인 실패] ID 토큰을 받지 못함: %s", login_error)
            result = GoogleLoginResult(status="failed")

    response = RedirectResponse(
        attempt["return_to"] if attempt else "/", status_code=302, headers={"Cache-Control": "no-store"}
    )
    response.delete_cookie(ATTEMPT_COOKIE, path=COOKIE_PATH, secure=True, httponly=True, samesite="lax")
    _set_cookie(response, RESULT_COOKIE, result.model_dump(exclude_none=True), RESULT_SECONDS, "strict")
    return response


@router.post("/auth/google/result")
def take_google_login_result(request: Request, response: Response) -> GoogleLoginResult:
    """구글에 다녀온 결과를 한 번 가져간다. 다시 물으면 없다고 답한다."""
    result = _read_cookie(request, RESULT_COOKIE)
    response.headers["Cache-Control"] = "no-store"
    response.delete_cookie(RESULT_COOKIE, path=COOKIE_PATH, secure=True, httponly=True, samesite="strict")
    return GoogleLoginResult(**result) if result else GoogleLoginResult(status="none")
