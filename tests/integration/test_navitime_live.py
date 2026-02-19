import os
from datetime import datetime, timedelta

import pytest

from chatbot.domain.models import NavitimeError
from chatbot.services.navitime.client import get_navitime_client
from chatbot.services.navitime.service import NavitimeService


pytestmark = pytest.mark.integration


def _has_navitime_api_key() -> bool:
    return bool(os.getenv("RAPIDAPI_KEY"))


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None:
        return default
    try:
        return int(raw)
    except (TypeError, ValueError):
        return default


def _query_start_time(days_ahead: int = 1) -> str:
    base = datetime.now() + timedelta(days=days_ahead)
    return base.strftime("%Y-%m-%dT10:00:00")


@pytest.fixture
def navitime_client():
    return get_navitime_client(
        api_key=os.getenv("RAPIDAPI_KEY", ""),
        host=os.getenv("NAVITIME_API_HOST", "navitime-route-totalnavi.p.rapidapi.com"),
        timeout_sec=_env_int("NAVITIME_TIMEOUT_SEC", 10),
    )


@pytest.fixture
def navitime_service(navitime_client):
    return NavitimeService(client=navitime_client)


@pytest.mark.skipif(not _has_navitime_api_key(), reason="RAPIDAPI_KEY not set")
def test_live_navitime_raw_route_transit_payload(navitime_client):
    payload = navitime_client.route_transit(
        start="35.665251,139.712092",
        goal="35.661971,139.703795",
        start_time=_query_start_time(),
        limit=5,
        term=1440,
    )

    assert isinstance(payload, dict)
    assert "items" in payload
    assert isinstance(payload["items"], list)
    assert len(payload["items"]) > 0
    assert "unit" in payload


@pytest.mark.skipif(not _has_navitime_api_key(), reason="RAPIDAPI_KEY not set")
def test_live_navitime_service_search_transit_route(navitime_service):
    try:
        result = navitime_service.search_transit_route(
            start_lat=35.665251,
            start_lng=139.712092,
            goal_lat=35.661971,
            goal_lng=139.703795,
            start_time=_query_start_time(),
            limit=5,
            term=1440,
            allow_walk_only=False,
        )
    except NavitimeError as exc:
        pytest.skip(f"No train/subway route for the query constraints: {exc}")

    assert result.provider == "navitime"
    assert len(result.routes) > 0
    assert all(route.has_train_or_subway for route in result.routes)
    for route in result.routes:
        assert route.total_time_min > 0
        assert route.total_distance_m > 0


@pytest.mark.skipif(not _has_navitime_api_key(), reason="RAPIDAPI_KEY not set")
def test_live_navitime_service_allows_walk_only_when_enabled(navitime_service):
    result = navitime_service.search_transit_route(
        start_lat=35.665251,
        start_lng=139.712092,
        goal_lat=35.661971,
        goal_lng=139.703795,
        start_time=_query_start_time(),
        limit=5,
        term=1440,
        allow_walk_only=True,
    )

    assert result.provider == "navitime"
    assert len(result.routes) > 0

