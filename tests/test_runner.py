"""여행 실행기(가짜 서비스·메모리 저장소 사용, 실행은 제출한 자리에서 바로 끝낸다)."""

import pytest

from backend.api.runner import INTERRUPTED_RUN_ERROR, STALE_DOCUMENT_ERROR, TripRunner
from backend.models.trip_document import trip_status
from tests.fakes import FakeTripRepository, ImmediateExecutor, route_optimization_response


@pytest.fixture
def trips():
    return FakeTripRepository()


@pytest.fixture
def runner(services, trips):
    return TripRunner(services, trips, ImmediateExecutor())


def test_runs_stage_of_each_run_and_saves_result(trips, runner, trip_input):
    trip, place_run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"))
    runner.submit(place_run)
    route_run = trips.create_run(trip.id, "routes", None, 2)
    runner.submit(route_run)
    schedule_run = trips.create_run(trip.id, "schedule", [1, 3], 3)
    runner.submit(schedule_run)

    saved = trips.get_trip(trip.id)
    # 실행마다 그 단계 결과를 저장하고 문서 단계와 revision을 올린다
    assert (saved.stage, saved.revision) == ("schedule", 4)
    assert [route["day"] for route in saved.schedule["daily_routes"]] == [1, 3]
    assert [trips.runs[run.id].status for run in (place_run, route_run, schedule_run)] == ["succeeded"] * 3
    # 날짜를 지정한 실행은 지정한 일차만 계산하고 센다
    assert trips.progress == [
        ("routes", 0, 3), ("routes", 1, 3), ("routes", 2, 3), ("routes", 3, 3),
        ("schedule", 0, 2), ("schedule", 1, 2), ("schedule", 2, 2),
    ]


def test_route_run_with_failed_day_still_succeeds(trips, runner, trip_input, services):
    # 2일차 동선 최적화에서 외부 오류가 나면 그날만 실패한다
    def respond(prompt: str) -> dict:
        if "여행 날짜: 2027-01-16" in prompt:
            raise RuntimeError("LLM 호출 실패")
        return route_optimization_response(prompt)

    services.llm.responses["route_optimization"] = respond
    trip, place_run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"))
    runner.submit(place_run)
    route_run = trips.create_run(trip.id, "routes", None, 2)

    runner.submit(route_run)

    assert trips.runs[route_run.id].status == "succeeded"
    assert trips.get_trip(trip.id).routes["failed_route_days"] == [{"day": 2, "reason": "LLM 호출 실패"}]


def test_result_is_not_saved_when_document_changed(trips, runner, trip_input):
    trip, run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"))
    # 실행을 만든 뒤 편집 저장 등으로 문서 revision이 바뀐 경우
    trips.trips[trip.id] = trip.model_copy(update={"revision": 2})

    runner.submit(run)

    saved = trips.get_trip(trip.id)
    assert (saved.stage, saved.revision, saved.places) == ("input", 2, None)
    assert (trips.runs[run.id].status, trips.runs[run.id].error) == ("failed", STALE_DOCUMENT_ERROR)


def test_fail_interrupted_runs(trips, runner, trip_input):
    # 서버가 꺼질 때 대기 중이던 실행(작업 스레드에 넣기 전에 멈춤)
    trip, run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"))

    assert runner.fail_interrupted_runs() == 1

    interrupted = trips.runs[run.id]
    assert (interrupted.status, interrupted.error) == ("failed", INTERRUPTED_RUN_ERROR)
    # 화면에서는 실패로 보여 다시 시도할 수 있다
    assert trip_status(trips.get_trip(trip.id), interrupted) == "failed"


def test_run_names_trace_and_attaches_trip_ids(trips, runner, trip_input, monkeypatch):
    # LangSmith에서 찾을 수 있도록 단계 이름과 여행·실행 ID를 그래프 실행 설정으로 넘긴다
    configs = []

    def record_run_stage(stage, document, days, services, on_progress, config):
        configs.append(config)
        return {"day_city_plans": []}

    monkeypatch.setattr("backend.api.runner.run_stage", record_run_stage)
    trip, run = trips.create_trip_with_run("ai", trip_input.model_dump(mode="json"))

    runner.submit(run)

    assert configs == [{
        "run_name": "A 장소 계획",
        "metadata": {"trip_id": str(trip.id), "trip_run_id": str(run.id), "days": None},
    }]
