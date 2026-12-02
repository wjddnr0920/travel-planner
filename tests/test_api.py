"""새 API 서버(가짜 서비스·메모리 저장소 사용, 실행은 요청 안에서 바로 끝낸다)."""

from datetime import date
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.api.runner import INTERRUPTED_RUN_ERROR, TripRunner
from backend.api.trips import ACTIVE_RUN_ERROR, STALE_REVISION_ERROR
from tests.fakes import PLACES, FakeTripRepository, ImmediateExecutor, city_planning_response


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


def restore(client, trip_id: str) -> dict:
    # 새로고침처럼 문서·최근 실행·화면 상태를 다시 읽는다
    return client.get(f"/api/v2/trips/{trip_id}").json()


def create_trip(client) -> dict:
    # 여행을 만들고(A 실행) 복원한 결과
    created = client.post("/api/v2/trips", json=trip_payload()).json()
    return restore(client, created["trip"]["id"])


def confirm(client, trip: dict, stage: str, **fields):
    # 화면이 가진 revision으로 단계를 확정한다
    return client.post(
        f"/api/v2/trips/{trip['trip']['id']}/stages/{stage}/confirm",
        json={"revision": trip["trip"]["revision"], **fields},
    )


def edit(client, trip_id: str, revision: int, stage: str, result: dict):
    return client.patch(
        f"/api/v2/trips/{trip_id}",
        json={"revision": revision, "stage": stage, "result": result},
    )


def fail(prompt: str) -> dict:
    raise RuntimeError("LLM 호출 실패")


def test_create_trip_runs_place_stage_and_waits_for_review(client, trips):
    response = client.post("/api/v2/trips", json=trip_payload())

    assert response.status_code == 201
    created = response.json()
    trip_id, run_id = created["trip"]["id"], created["run"]["id"]
    # 생성 응답은 실행 결과를 기다리지 않은 상태이고, 첫 실행은 A(장소 계획)다
    assert (created["trip"]["stage"], created["run"]["status"], created["run"]["stage"], created["status"]) == (
        "input", "queued", "places", "running",
    )

    restored = client.get(f"/api/v2/trips/{trip_id}").json()
    trip = restored["trip"]
    # A 결과만 저장하고 ① 확인을 기다린다. B·C는 확정해야 실행한다
    assert (trip["stage"], trip["revision"], restored["status"]) == ("places", 2, "review")
    assert trip["input"]["visit_places"][0]["place_id"] == "pid-castle"
    assert trip["places"]["hotel"]["place_id"] == "pid-hotel"
    # 화면이 쓰도록 여행 입력으로 계산한 일차 정보를 함께 준다
    assert [(day["day"], day["move_only"]) for day in restored["trip_days"]] == [(1, False), (2, False), (3, False)]
    assert (trip["routes"], trip["schedule"]) == (None, None)
    assert restored["run"]["id"] == run_id

    run = client.get(f"/api/v2/trips/{trip_id}/runs/{run_id}").json()
    assert (run["status"], run["stage"], run["days"], run["done_days"], run["total_days"], run["error"]) == (
        "succeeded", "places", None, None, None, None,
    )
    # A는 일차를 나누지 않아 진행 일차를 갱신하지 않는다
    assert trips.progress == []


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


def test_failed_place_stage_marks_run_failed_and_can_be_retried(client, services):
    services.llm.responses["city_planning"] = fail

    restored = create_trip(client)
    trip_id, run_id = restored["trip"]["id"], restored["run"]["id"]

    # A가 실패하면 문서는 입력 상태로 남고, 실행은 이유와 함께 실패로 끝난다
    assert (restored["trip"]["stage"], restored["trip"]["places"], restored["status"]) == ("input", None, "failed")
    assert (restored["run"]["status"], restored["run"]["error"]) == ("failed", "LLM 호출 실패")

    # 외부 서비스가 다시 되면 같은 단계를 다시 실행한다
    services.llm.responses["city_planning"] = city_planning_response
    response = client.post(f"/api/v2/trips/{trip_id}/runs/{run_id}/retry", json={"revision": 1})

    assert response.status_code == 202
    assert response.json()["run"]["stage"] == "places"
    retried = restore(client, trip_id)
    assert (retried["trip"]["stage"], retried["status"]) == ("places", "review")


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


def test_confirm_runs_next_stage_until_done(client):
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]

    response = confirm(client, trip, "places")

    assert response.status_code == 202
    # 응답은 실행 결과를 기다리지 않은 새 실행(B 동선 계획)
    assert (response.json()["run"]["stage"], response.json()["status"]) == ("routes", "running")
    trip = restore(client, trip_id)
    assert (trip["trip"]["stage"], trip["trip"]["revision"], trip["status"]) == ("routes", 3, "review")

    confirm(client, trip, "routes")

    trip = restore(client, trip_id)
    assert (trip["trip"]["stage"], trip["trip"]["revision"], trip["status"]) == ("schedule", 4, "done")
    assert [route["day"] for route in trip["trip"]["schedule"]["daily_routes"]] == [1, 2, 3]


def test_confirm_with_days_recalculates_only_those_days(client, services):
    trip = create_trip(client)
    confirm(client, trip, "places")
    trip = restore(client, trip["trip"]["id"])
    confirm(client, trip, "routes")
    trip = restore(client, trip["trip"]["id"])
    services.transit.calls.clear()

    # 완료된 여행에서 시간표 3일차만 다시 만든다(실패한 날 다시 만들기와 같은 호출). 중복은 하나로 친다
    run = confirm(client, trip, "routes", days=[3, 3]).json()["run"]

    assert run["days"] == [3]
    assert {departure_at.date() for _, _, departure_at in services.transit.calls} == {date(2027, 1, 17)}
    trip = restore(client, trip["trip"]["id"])
    assert (trip["trip"]["stage"], trip["trip"]["revision"], trip["status"]) == ("schedule", 5, "done")


def test_confirm_rejects_stale_revision_and_active_run(client, trips):
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]

    # 화면이 옛 revision을 들고 있는 경우
    stale = client.post(f"/api/v2/trips/{trip_id}/stages/places/confirm", json={"revision": 1})
    assert (stale.status_code, stale.json()["detail"]) == (409, STALE_REVISION_ERROR)

    # 다른 탭에서 먼저 확정해 대기 중인 실행이 있는 경우
    trips.create_run(UUID(trip_id), "routes", None, 2)
    active = confirm(client, trip, "places")
    assert (active.status_code, active.json()["detail"]) == (409, ACTIVE_RUN_ERROR)


def test_confirm_rejects_stage_not_reached_and_invalid_days(client):
    trip = create_trip(client)

    # 문서가 ① 확인 단계라 동선은 아직 확정할 수 없다
    not_reached = confirm(client, trip, "routes")
    assert (not_reached.status_code, not_reached.json()["detail"]) == (409, "아직 확정할 수 없는 단계입니다.")
    # 동선을 처음 계산할 때는 날짜를 고를 수 없다
    first_run = confirm(client, trip, "places", days=[2])
    assert (first_run.status_code, first_run.json()["detail"]) == (422, "처음 실행하는 단계는 날짜를 고를 수 없습니다.")

    confirm(client, trip, "places")
    trip = restore(client, trip["trip"]["id"])

    unknown = confirm(client, trip, "places", days=[2, 9])
    assert (unknown.status_code, unknown.json()["detail"]) == (422, "여행 일차가 아닌 날짜가 있습니다: 9")
    assert confirm(client, trip, "places", days=[]).status_code == 422


def test_confirm_routes_requires_route_plan(client, services):
    # 모든 날의 동선 최적화가 실패해 시간표를 만들 동선이 없다
    services.llm.responses["route_optimization"] = fail
    trip = create_trip(client)
    confirm(client, trip, "places")
    trip = restore(client, trip["trip"]["id"])

    response = confirm(client, trip, "routes")

    assert (response.status_code, response.json()["detail"]) == (422, "고른 날짜에 확정할 동선이 없습니다.")


def test_edit_saves_stage_and_moves_back_keeping_later_results(client):
    trip = create_trip(client)
    confirm(client, trip, "places")
    trip = restore(client, trip["trip"]["id"])
    places = trip["trip"]["places"]
    places["days"][0]["places"][0]["planned_activity"] = "직접 고친 활동"

    response = edit(client, trip["trip"]["id"], 3, "places", places)

    assert response.status_code == 200
    edited = response.json()
    # 장소를 고치면 문서 단계가 places로 돌아가고, 동선 결과는 다시 확정할 때까지 남는다
    assert (edited["trip"]["stage"], edited["trip"]["revision"], edited["status"]) == ("places", 4, "review")
    assert edited["trip"]["places"]["days"][0]["places"][0]["planned_activity"] == "직접 고친 활동"
    assert edited["trip"]["routes"] == trip["trip"]["routes"]


def test_edit_rejects_later_stage_stale_revision_invalid_result_and_active_run(client, trips):
    trip = create_trip(client)
    trip_id, places = trip["trip"]["id"], trip["trip"]["places"]
    empty_routes = {"daily_route_inputs": [], "assigned_daily_plans": [], "failed_route_days": []}

    # ① 확인 단계에서는 동선을 고칠 수 없다
    later = edit(client, trip_id, 2, "routes", empty_routes)
    assert (later.status_code, later.json()["detail"]) == (409, "아직 확인할 차례가 아닌 단계는 수정할 수 없습니다.")
    stale = edit(client, trip_id, 1, "places", places)
    assert (stale.status_code, stale.json()["detail"]) == (409, STALE_REVISION_ERROR)
    # A 결과 형식이 아니면 받지 않는다
    assert edit(client, trip_id, 2, "places", {"hotel_info": {}}).status_code == 422

    trips.create_run(UUID(trip_id), "routes", None, 2)
    active = edit(client, trip_id, 2, "places", places)
    assert (active.status_code, active.json()["detail"]) == (409, ACTIVE_RUN_ERROR)
    # 거절한 요청은 문서를 바꾸지 않는다
    assert trips.get_trip(UUID(trip_id)).revision == 2


def test_retry_reruns_interrupted_route_run(client, trips):
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]
    # 확정한 B 실행이 서버 재시작으로 멈춘 경우
    run = trips.create_run(UUID(trip_id), "routes", None, 2)
    trips.fail_run(run.id, INTERRUPTED_RUN_ERROR)
    assert restore(client, trip_id)["status"] == "failed"

    response = client.post(f"/api/v2/trips/{trip_id}/runs/{run.id}/retry", json={"revision": 2})

    assert response.status_code == 202
    trip = restore(client, trip_id)
    assert (trip["trip"]["stage"], trip["trip"]["revision"], trip["status"]) == ("routes", 3, "review")


def test_retry_rejects_runs_that_cannot_be_retried(client, trips):
    trip = create_trip(client)
    trip_id, place_run_id = trip["trip"]["id"], trip["run"]["id"]
    runs_url = f"/api/v2/trips/{trip_id}/runs"

    # 성공한 실행과 없는 실행
    succeeded = client.post(f"{runs_url}/{place_run_id}/retry", json={"revision": 2})
    assert (succeeded.status_code, succeeded.json()["detail"]) == (409, "다시 시도할 수 있는 실행이 아닙니다.")
    assert client.post(f"{runs_url}/{uuid4()}/retry", json={"revision": 2}).status_code == 404

    # 실패한 뒤 장소를 고쳤으면 그 실패는 지난 일이라 확인 대기가 되고, 다시 시도 대신 확정한다
    run = trips.create_run(UUID(trip_id), "routes", None, 2)
    trips.fail_run(run.id, INTERRUPTED_RUN_ERROR)
    edit(client, trip_id, 2, "places", trip["trip"]["places"])

    assert restore(client, trip_id)["status"] == "review"
    assert client.post(f"{runs_url}/{run.id}/retry", json={"revision": 3}).status_code == 409
