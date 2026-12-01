"""새 API 서버(가짜 서비스·메모리 저장소 사용, 실행은 요청 안에서 바로 끝낸다)."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.api.runner import TripRunner
from tests.fakes import PLACES, FakeTripRepository, ImmediateExecutor, route_optimization_response


@pytest.fixture
def trips():
    return FakeTripRepository()


@pytest.fixture
def client(services, trips):
    # 실제 DB·외부 서비스를 만드는 lifespan은 실행하지 않고 가짜로 채운다
    app = create_app()
    app.state.services = services
    app.state.trips = trips
    app.state.runner = TripRunner(services, trips, ImmediateExecutor())
    return TestClient(app)


def trip_payload(**fields) -> dict:
    # 오사카 2박 3일, 요청 장소는 오사카성
    payload = {
        "entry_date": "2027-01-15",
        "entry_time": "10:00",
        "departure_date": "2027-01-17",
        "departure_time": "22:00",
        "prefecture": "오사카",
        "pace": "널널",
        "style": "도시 위주",
        "visit_places": [PLACES["오사카성"]],
    }
    payload.update(fields)
    return payload


def test_create_trip_runs_all_stages_and_saves_results(client, trips):
    response = client.post("/api/v2/trips", json=trip_payload())

    assert response.status_code == 201
    created = response.json()
    trip_id, run_id = created["trip"]["id"], created["run"]["id"]
    # 생성 응답은 실행 결과를 기다리지 않은 상태
    assert (created["trip"]["stage"], created["run"]["status"]) == ("input", "queued")

    restored = client.get(f"/api/v2/trips/{trip_id}").json()
    trip = restored["trip"]
    # 생성(1) 뒤 A·B·C 결과를 한 번씩 저장
    assert (trip["stage"], trip["revision"]) == ("schedule", 4)
    assert trip["input"]["visit_places"][0]["place_id"] == "pid-castle"
    assert trip["places"]["hotel_info"]["place_id"] == "pid-hotel"
    assert trip["routes"]["failed_route_days"] == []
    assert [route["day"] for route in trip["schedule"]["daily_routes"]] == [1, 2, 3]
    assert restored["run"]["id"] == run_id

    run = client.get(f"/api/v2/trips/{trip_id}/runs/{run_id}").json()
    assert (run["status"], run["stage"], run["done_days"], run["total_days"], run["error"]) == (
        "succeeded", "schedule", 3, 3, None,
    )
    # 단계 시작과 날짜별 작업 완료마다 진행 상태를 갱신
    assert trips.progress == [
        ("places", None, None),
        ("routes", 0, 3), ("routes", 1, 3), ("routes", 2, 3), ("routes", 3, 3),
        ("schedule", 0, 3), ("schedule", 1, 3), ("schedule", 2, 3), ("schedule", 3, 3),
    ]


def test_create_trip_rejects_input_without_activity_time(client, trips):
    # 1박 2일, 21:00 입국·10:00 출국이라 모든 날이 이동만 하는 날
    response = client.post(
        "/api/v2/trips",
        json=trip_payload(entry_time="21:00", departure_date="2027-01-16", departure_time="10:00"),
    )

    assert response.status_code == 422
    assert "활동할 수 있는 시간이 없어 일정을 만들 수 없습니다" in response.json()["detail"][0]["msg"]
    assert trips.trips == {}


def test_create_trip_rejects_unknown_airport_code(client, trips):
    response = client.post(
        "/api/v2/trips",
        json=trip_payload(entry_airport_code="KIX", departure_airport_code="XXX"),
    )

    assert response.status_code == 422
    assert response.json()["detail"] == "공항 목록에 없는 공항 코드입니다: XXX"
    assert trips.trips == {}


def test_unknown_trip_and_other_trips_run_are_not_found(client):
    created = client.post("/api/v2/trips", json=trip_payload()).json()
    trip_id, run_id = created["trip"]["id"], created["run"]["id"]

    assert client.get(f"/api/v2/trips/{uuid4()}").status_code == 404
    # 실행 ID가 맞아도 다른 여행 ID로는 조회되지 않는다
    assert client.get(f"/api/v2/trips/{uuid4()}/runs/{run_id}").status_code == 404
    assert client.get(f"/api/v2/trips/{trip_id}/runs/{uuid4()}").status_code == 404
    assert client.get("/api/v2/trips/not-a-uuid").status_code == 422


def test_failed_place_stage_marks_run_failed(client, services):
    def fail(prompt: str) -> dict:
        raise RuntimeError("LLM 호출 실패")

    services.llm.responses["city_planning"] = fail

    created = client.post("/api/v2/trips", json=trip_payload()).json()
    restored = client.get(f"/api/v2/trips/{created['trip']['id']}").json()

    # A가 실패하면 문서는 입력 상태로 남고, 실행은 이유와 함께 실패로 끝난다
    assert (restored["trip"]["stage"], restored["trip"]["places"]) == ("input", None)
    assert (restored["run"]["status"], restored["run"]["error"]) == ("failed", "LLM 호출 실패")


def test_failed_route_day_still_succeeds_with_failed_days(client, services):
    # 2일차 동선 최적화에서 외부 오류가 나면 그날만 실패한다
    def respond(prompt: str) -> dict:
        if "여행 날짜: 2027-01-16" in prompt:
            raise RuntimeError("LLM 호출 실패")
        return route_optimization_response(prompt)

    services.llm.responses["route_optimization"] = respond

    created = client.post("/api/v2/trips", json=trip_payload()).json()
    restored = client.get(f"/api/v2/trips/{created['trip']['id']}").json()

    assert restored["run"]["status"] == "succeeded"
    assert restored["trip"]["routes"]["failed_route_days"] == [{"day": 2, "reason": "LLM 호출 실패"}]
    assert [route["day"] for route in restored["trip"]["schedule"]["daily_routes"]] == [1, 3]


def test_trip_days_marks_move_only_days(client):
    # 21:00 입국·10:30 출국이라 첫날과 마지막 날은 이동만 하는 날
    response = client.post(
        "/api/v2/trip-days",
        json={
            "entry_date": "2027-01-15",
            "entry_time": "21:00",
            "departure_date": "2027-01-17",
            "departure_time": "10:30",
        },
    )

    assert response.status_code == 200
    assert [(day["day"], day["move_only"]) for day in response.json()] == [(1, True), (2, False), (3, True)]


def test_airports_list_with_airlines(client):
    airports = client.get("/api/v2/airports").json()

    assert [(airport["airport_code"], airport["airlines"]) for airport in airports] == [
        ("ITM", ["대한항공"]),
        ("KIX", ["대한항공"]),
    ]
