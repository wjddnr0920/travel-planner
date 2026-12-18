"""여행 실행기(가짜 서비스·메모리 저장소 사용, 실행은 제출한 자리에서 바로 끝낸다)."""

from uuid import uuid4

import pytest

from backend.api.runner import INTERRUPTED_RUN_ERROR, RUN_RECORD_ERROR, STALE_DOCUMENT_ERROR, TripRunner
from backend.api.trips import trip_view
from backend.graphs.route_stage import ROUTE_DAY_FAILURE_REASON
from tests.fakes import FakeTripRepository, ImmediateExecutor, fail_second_day_route


@pytest.fixture
def trips():
    return FakeTripRepository()


@pytest.fixture
def runner(services, trips):
    return TripRunner(services, trips, ImmediateExecutor())


def test_runs_stage_of_each_run_and_saves_result(trips, runner, trip_input):
    trip, place_run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"), uuid4(), None)
    runner.submit(place_run)
    route_run = trips.create_run(trip.id, "routes", None, 2, None)
    runner.submit(route_run)
    schedule_run = trips.create_run(trip.id, "schedule", [1, 3], 3, None)
    runner.submit(schedule_run)

    saved = trips.get_trip(trip.id)
    # 실행마다 그 단계 결과를 저장하고 revision을 올린다. 동선은 일정 문서의 순서와 식당을 바꾼다
    assert saved.revision == 4
    assert [[stop["kind"] for stop in day["stops"]] for day in saved.itinerary["days"]] == [
        ["attraction", "meal", "meal"],
        ["attraction", "meal", "attraction", "attraction", "meal"],
        ["attraction", "meal", "meal"],
    ]
    assert [route["day"] for route in saved.schedule["daily_routes"]] == [1, 3]
    # 조회한 영업시간도 남겨, 동선이 조회한 곳을 시간표가 다시 조회하지 않는다
    assert set(saved.opening_hours) == {"pid-dotonbori", "pid-castle", "pid-kuromon", "pid-shinsaibashi", "pid-ebisubashi"}
    assert [trips.runs[run.id].status for run in (place_run, route_run, schedule_run)] == ["succeeded"] * 3
    # 날짜를 지정한 실행은 지정한 일차만 계산하고 센다
    assert trips.progress == [
        ("routes", 0, 3), ("routes", 1, 3), ("routes", 2, 3), ("routes", 3, 3),
        ("schedule", 0, 2), ("schedule", 1, 2), ("schedule", 2, 2),
    ]


def test_route_run_with_failed_day_still_succeeds(trips, runner, trip_input, services):
    # 2일차 동선 최적화에서 외부 오류가 나면 그날만 실패한다
    services.llm.responses["route_optimization"] = fail_second_day_route
    trip, place_run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"), uuid4(), None)
    runner.submit(place_run)
    route_run = trips.create_run(trip.id, "routes", None, 2, None)

    runner.submit(route_run)

    assert trips.runs[route_run.id].status == "succeeded"
    assert [day["route_failure"] for day in trips.get_trip(trip.id).itinerary["days"]] == [None, ROUTE_DAY_FAILURE_REASON, None]


def test_result_is_not_saved_when_document_changed(trips, runner, trip_input):
    trip, run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"), uuid4(), None)
    # 실행을 만든 뒤 편집 저장 등으로 문서 revision이 바뀐 경우
    trips.trips[trip.id] = trip.model_copy(update={"revision": 2})

    runner.submit(run)

    saved = trips.get_trip(trip.id)
    assert (saved.revision, saved.itinerary) == (2, None)
    assert (trips.runs[run.id].status, trips.runs[run.id].error) == ("failed", STALE_DOCUMENT_ERROR)


def test_fail_interrupted_runs(trips, runner, trip_input):
    # 서버가 꺼질 때 대기 중이던 실행(작업 스레드에 넣기 전에 멈춤)
    trip, run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"), uuid4(), None)

    assert runner.fail_interrupted_runs() == 1

    interrupted = trips.runs[run.id]
    assert (interrupted.status, interrupted.error) == ("failed", INTERRUPTED_RUN_ERROR)
    # 화면에서는 실패로 보여 다시 시도할 수 있다
    assert trip_view(trips.get_trip(trip.id), interrupted).status == "failed"


@pytest.mark.parametrize(
    ("broken", "left_status"),
    [
        # 실행 시작을 기록하지 못함
        ("start_run", "queued"),
        # 다 계산했는데 결과를 저장하지 못함
        ("save_run_result", "running"),
    ],
)
def test_run_left_active_by_record_error_fails_when_read(
    trips, runner, trip_input, monkeypatch, caplog, broken, left_status,
):
    def raise_db_error(*args):
        raise RuntimeError("DB 연결 끊김")

    monkeypatch.setattr(trips, broken, raise_db_error)
    trip, run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"), uuid4(), None)

    runner.submit(run)

    # 작업 스레드는 오류로 끝났는데 실행은 대기·실행 중으로 남는다
    assert trips.runs[run.id].status == left_status
    assert f"[여행 실행 기록 실패] run={run.id}" in caplog.text
    # 실행을 읽을 때 실패로 바꿔 화면에서 다시 시도할 수 있게 한다
    orphaned = runner.fail_if_orphaned(trips.runs[run.id])
    assert (orphaned.status, orphaned.error) == ("failed", RUN_RECORD_ERROR)
    assert trips.runs[run.id] == orphaned
    assert trip_view(trips.get_trip(trip.id), orphaned).status == "failed"


def test_fail_if_orphaned_keeps_runs_not_ended_by_error(trips, runner, trip_input):
    trip, run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"), uuid4(), None)
    # 막 만들어 아직 작업 스레드에 넘기지 않은 실행
    assert runner.fail_if_orphaned(run) == run

    runner.submit(run)

    # 끝까지 기록한 실행
    succeeded = trips.runs[run.id]
    assert succeeded.status == "succeeded"
    assert runner.fail_if_orphaned(succeeded) == succeeded


def test_run_names_trace_and_attaches_trip_ids(trips, runner, trip_input, monkeypatch):
    # LangSmith에서 찾을 수 있도록 단계 이름과 여행·실행 ID를 그래프 실행 설정으로 넘긴다
    configs = []

    def record_run_stage(stage, document, days, services, on_progress, config):
        configs.append(config)
        return {}

    monkeypatch.setattr("backend.api.runner.run_stage", record_run_stage)
    trip, run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"), uuid4(), None)

    runner.submit(run)

    assert configs == [{
        "run_name": "A 장소 계획",
        "metadata": {"trip_id": str(trip.id), "trip_run_id": str(run.id), "days": None},
    }]
