"""테스트 공통 fixture."""

from datetime import date, time
from types import SimpleNamespace

import pytest

from backend.graphs.context import GraphContext
from backend.models.trip_input import TravelPlanningInput
from tests.fakes import build_fake_services


@pytest.fixture
def services():
    return build_fake_services()


@pytest.fixture
def runtime(services):
    # 노드는 runtime.context.services만 쓰므로 실행 컨텍스트만 흉내 낸다
    return SimpleNamespace(context=GraphContext(services=services))


@pytest.fixture
def trip_input():
    # 오사카 2박 3일(금~일). 요청 장소 중 하나는 검색되지 않는 장소
    return TravelPlanningInput(
        entry_date=date(2027, 1, 15),
        entry_time=time(10, 0),
        departure_date=date(2027, 1, 17),
        departure_time=time(22, 0),
        prefecture="오사카",
        pace="널널",
        style="도시 위주",
        visit_place=["오사카성", "없는 장소"],
    )
