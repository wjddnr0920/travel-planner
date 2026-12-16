"""구글에 보낸 요청의 연결이 끊겼을 때 다시 보내기.

구글 SDK와 requests는 응답을 기다리다 연결이 끊기면 다시 보내지 않는다. 그대로 두면 조회 하나만 끊겨도
그날 동선이나 장소 계획 전체가 실패하므로, 끊긴 요청만 잠깐 기다렸다가 다시 보낸다.
응답을 기다리다 끊긴 요청은 구글이 이미 처리했을 수 있어 한 건이 더 청구될 수 있다. 그래도 그날 전체를 다시 만드는 것보다 적다.
"""

import logging
import random
import time
from collections.abc import Callable
from typing import ParamSpec, TypeVar

import httpx2
import requests
from google.genai._interactions import APIConnectionError

logger = logging.getLogger(__name__)

# 연결이 끊긴 요청을 다시 보내는 최대 횟수(첫 요청 제외)
MAX_CONNECTION_RETRIES = 3
# 처음 다시 보내기 전에 기다리는 시간(초). 다시 보낼 때마다 두 배로 늘린다
FIRST_WAIT_SECONDS = 1.0

# 연결이 끊겨 응답을 받지 못한 오류. 오류 응답(4xx·5xx)과 응답이 제한 시간을 넘긴 것은 넣지 않는다
DISCONNECTED_ERRORS = (
    # LLM 단계(LangChain): 응답을 기다리거나 받다가 끊김.
    # 연결을 맺다 끊긴 것(ConnectError)은 SDK가 이미 여러 번 다시 보낸 뒤라 넣지 않는다
    httpx2.ReadError,
    httpx2.RemoteProtocolError,
    # 관람 시간 조사(Interactions API): SDK가 연결 오류를 모두 이 오류로 바꾼다
    APIConnectionError,
    # 영업시간 조회와 장소 검색(requests): 연결을 맺거나 응답을 기다리다 끊김, 응답 내용을 받다 끊김
    requests.ConnectionError,
    requests.exceptions.ChunkedEncodingError,
)

ParamsT = ParamSpec("ParamsT")
ResponseT = TypeVar("ResponseT")


def retry_on_disconnect(
    label: str,
    send: Callable[ParamsT, ResponseT],
    *args: ParamsT.args,
    **kwargs: ParamsT.kwargs,
) -> ResponseT:
    """send를 불러 응답을 돌려준다. 연결이 끊기면 최대 MAX_CONNECTION_RETRIES번 다시 부르고, 끝까지 끊기면 그 오류를 그대로 올린다.

    label은 로그에 적을 조회 이름이다.
    """
    for retry in range(MAX_CONNECTION_RETRIES):
        try:
            return send(*args, **kwargs)
        except DISCONNECTED_ERRORS as error:
            # 함께 끊긴 요청들이 한꺼번에 다시 몰리지 않게 기다리는 시간을 조금씩 다르게 한다
            wait_seconds = FIRST_WAIT_SECONDS * 2**retry * random.uniform(0.5, 1.5)
            logger.warning(
                "[%s 연결 끊김] %.1f초 뒤 다시 보냄(%d/%d): %s",
                label,
                wait_seconds,
                retry + 1,
                MAX_CONNECTION_RETRIES,
                error,
            )
            time.sleep(wait_seconds)

    return send(*args, **kwargs)
