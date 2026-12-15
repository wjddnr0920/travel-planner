"""로그인 확인(Supabase Auth).

화면은 구글로 로그인한 뒤 Supabase가 발급한 토큰을 `Authorization: Bearer <토큰>`으로 보낸다.
서버는 그 토큰을 Supabase 공개 키(JWKS, ES256)로 확인해 누가 보냈는지 안다.
"""

from collections.abc import Callable
from typing import Annotated, Any
from uuid import UUID

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

router = APIRouter()

LOGIN_REQUIRED_ERROR = "로그인이 필요해요."
INVALID_TOKEN_ERROR = "로그인이 끝났어요. 다시 로그인해 주세요."
KEY_FETCH_ERROR = "로그인을 확인하지 못했어요. 잠시 후 다시 시도해 주세요."


class AuthUser(BaseModel):
    """로그인한 사용자. 이름과 사진은 구글 계정 정보에서 온다."""

    id: UUID
    email: str | None
    name: str | None
    avatar_url: str | None


class TokenVerifier:
    """Supabase가 서명한 로그인 토큰을 확인한다.

    signing_key는 토큰 머리의 키 ID로 공개 키를 찾는다. 실제로는 Supabase JWKS에서 받아 캐시하고,
    테스트는 임시 키를 넣는다.
    """

    def __init__(self, issuer: str, signing_key: Callable[[str], Any]):
        self._issuer = issuer
        self._signing_key = signing_key

    @classmethod
    def for_supabase(cls, supabase_url: str) -> "TokenVerifier":
        issuer = f"{supabase_url.rstrip('/')}/auth/v1"
        jwks = jwt.PyJWKClient(f"{issuer}/.well-known/jwks.json", cache_keys=True)
        return cls(issuer, lambda token: jwks.get_signing_key_from_jwt(token).key)

    def verify(self, token: str) -> AuthUser:
        try:
            key = self._signing_key(token)
        except jwt.PyJWKClientConnectionError as error:
            # 공개 키를 받지 못한 것은 사용자 탓이 아니다
            raise HTTPException(status_code=503, detail=KEY_FETCH_ERROR) from error
        except (jwt.PyJWKClientError, jwt.InvalidTokenError) as error:
            raise HTTPException(status_code=401, detail=INVALID_TOKEN_ERROR) from error
        try:
            claims = jwt.decode(token, key, algorithms=["ES256"], audience="authenticated", issuer=self._issuer)
        except jwt.InvalidTokenError as error:
            raise HTTPException(status_code=401, detail=INVALID_TOKEN_ERROR) from error
        metadata = claims.get("user_metadata") or {}
        return AuthUser(
            id=UUID(claims["sub"]),
            email=claims.get("email"),
            name=metadata.get("full_name") or metadata.get("name"),
            avatar_url=metadata.get("avatar_url") or metadata.get("picture"),
        )


def current_user(request: Request) -> AuthUser:
    """로그인해야 쓸 수 있는 요청에 붙인다. 토큰이 없거나 맞지 않으면 401이다."""
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(status_code=401, detail=LOGIN_REQUIRED_ERROR)
    return request.app.state.token_verifier.verify(token)


# 로그인한 사용자를 받는 요청 인자. 로그인하지 않았으면 요청을 처리하기 전에 401로 끝난다
CurrentUser = Annotated[AuthUser, Depends(current_user)]


@router.get("/me")
def get_me(user: CurrentUser) -> AuthUser:
    """로그인한 사용자 정보. 화면의 로그인이 서버에서도 통하는지 확인할 때 쓴다."""
    return user
