"""테스트 공통 fixture."""

from datetime import date, time
from types import SimpleNamespace

import pytest

from backend.graphs.context import GraphContext
from backend.models.trip_input import SelectedPlace, TravelPlanningInput
from tests.fakes import PLACES, build_fake_services


@pytest.fixture
def services():
    return build_fake_services()


@pytest.fixture
def runtime(services):
    # 노드는 runtime.context만 쓰므로 실행 컨텍스트만 흉내 낸다. 시간표 노드가 쓰는 교통 조회도 넣는다
    return SimpleNamespace(context=GraphContext(services=services, transit=services.transit))


@pytest.fixture
def trip_input():
    # 오사카 2박 3일(금~일). 요청 장소는 자동완성으로 고른 오사카성, 숙소·공항은 고르지 않음
    return TravelPlanningInput(
        entry_date=date(2027, 1, 15),
        entry_time=time(10, 0),
        departure_date=date(2027, 1, 17),
        departure_time=time(22, 0),
        prefecture="오사카",
        pace="널널",
        style="도시 위주",
        visit_places=[SelectedPlace(**PLACES["오사카성"])],
    )
