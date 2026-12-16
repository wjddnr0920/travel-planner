"""새 API 서버(가짜 서비스·메모리 저장소 사용, 실행은 요청 안에서 바로 끝낸다)."""

import copy
from datetime import date, datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.api.auth import LOGIN_REQUIRED_ERROR, AuthUser, current_user
from backend.api.runner import INTERRUPTED_RUN_ERROR, RUN_RECORD_ERROR, TripRunner
from backend.api.trips import ACTIVE_RUN_ERROR, NO_AI_CREDITS_ERROR, STALE_REVISION_ERROR
from backend.repositories.ai_credits import AiCharge, korea_today
from tests.fakes import (
    BASE_LAT,
    BASE_LNG,
    PLACES,
    FakeTripRepository,
    ImmediateExecutor,
    city_planning_response,
    fail_second_day_route,
    place_planning_response,
    route_optimization_response,
)


# 요청을 보내는 계정. 토큰 확인은 test_auth에서 보고, 여기서는 로그인한 계정만 정해 둔다
OWNER = AuthUser(id=uuid4(), email="owner@example.com", name="주인", avatar_url=None)
OTHER = AuthUser(id=uuid4(), email="other@example.com", name="다른 사람", avatar_url=None)


@pytest.fixture
def trips():
    return FakeTripRepository()


@pytest.fixture
def client(services, trips):
    # 실제 DB·외부 서비스를 만드는 lifespan은 실행하지 않고 가짜로 채운다. 요청은 주인 계정으로 로그인한 것으로 둔다
    app = create_app()
    app.state.services = services
    app.state.trips = trips
    app.state.ai_credits = trips.credits
    app.state.unlimited_ai_users = frozenset()
    app.state.ai_max_trip_days = 5
    app.state.runner = TripRunner(services, trips, ImmediateExecutor())
    login_as(app, OWNER)
    return TestClient(app)


def login_as(app, user: AuthUser) -> None:
    app.dependency_overrides[current_user] = lambda: user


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


def scheduled_trip(client) -> dict:
    # 시간표까지 만든 여행(revision 4)을 복원한 결과
    trip = create_trip(client)
    confirm(client, trip, "places")
    trip = restore(client, trip["trip"]["id"])
    confirm(client, trip, "routes")
    return restore(client, trip["trip"]["id"])


def edit(client, trip_id: str, revision: int, stage: str, result: dict):
    return client.patch(
        f"/api/v2/trips/{trip_id}",
        json={"revision": revision, "stage": stage, "result": result},
    )


def edit_routes(client, trip_id: str, revision: int, days: list[dict]):
    return client.patch(
        f"/api/v2/trips/{trip_id}",
        json={"revision": revision, "stage": "routes", "days": days},
    )


def route_days(routes: dict) -> list[dict]:
    # 저장된 동선 결과를 고치지 않은 그대로 동선 편집 형식으로 바꾼다
    return [
        {
            "day": plan["daily_input"]["day"],
            "ordered_place_ids": list(plan["optimized_route"]["ordered_place_ids"]),
            "meals": [
                {
                    "meal_type": meal["meal_type"],
                    "anchor_place_id": meal["anchor_place_id"],
                    "after_visit_count": meal["after_visit_count"],
                    "restaurant": None if meal["selected"] is None else {"restaurant_id": meal["restaurant_id"]},
                }
                for meal in plan["selected_meals"]
            ],
        }
        for plan in routes["assigned_daily_plans"]
    ]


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


def test_create_trip_limits_region_and_requested_places(client, trips):
    castle = PLACES["오사카성"]
    requested = [{**castle, "place_id": f"pid-{number}"} for number in range(21)]

    # 화면에 없는 지역, 이름이나 주소가 너무 긴 요청 장소와 숙소는 받지 않는다
    for fields in (
        {"prefecture": "서울"},
        {"visit_places": [{**castle, "place_name": "가" * 201}]},
        {"visit_places": [{**castle, "address": "가" * 301}]},
        {"reserved_hotel": {**castle, "place_name": "가" * 201}},
    ):
        assert client.post("/api/v2/trips", json=trip_payload(**fields)).status_code == 422, fields
    # 요청 장소는 20곳까지다
    response = client.post("/api/v2/trips", json=trip_payload(visit_places=requested))
    assert response.status_code == 422
    assert "원하는 장소는 20곳까지 넣을 수 있어요." in response.json()["detail"][0]["msg"]
    assert trips.trips == {}

    longest = [{**place, "place_name": "가" * 200, "address": "나" * 300} for place in requested[:20]]
    assert client.post("/api/v2/trips", json=trip_payload(visit_places=longest)).status_code == 201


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


def test_restaurant_region_counts(client):
    counts = client.get("/api/v2/restaurant-regions").json()

    assert counts == {
        "scope_counts": {"식당": 3, "카페·디저트": 1},
        "prefecture_counts": {"Osaka": 3, "Kyoto": 1},
        "category_counts": {"라멘": 2, "돈카츠·튀김": 1, "카페": 1},
    }


def test_region_restaurants_lists_only_that_prefecture(client):
    osaka = client.get("/api/v2/restaurant-regions/Osaka").json()
    tochigi = client.get("/api/v2/restaurant-regions/Tochigi").json()

    assert [
        (item["restaurant_id"], item["post_count"], item["review_count"], item["sentiment_counts"])
        for item in osaka["restaurants"]
    ] == [
        ("1", 2, 1, {"만족": 1, "보통": 0, "불만족": 0}),
        ("2", 1, 0, {"만족": 0, "보통": 0, "불만족": 0}),
    ]
    # 사진은 사진 서비스가 만든 공개 주소이고, 사진이 없는 식당은 null이다
    assert [item["photo_url"] for item in osaka["restaurants"]] == ["https://photos.test/g-1/small.jpg", None]
    assert tochigi == {"restaurants": []}


def test_restaurant_detail_and_unknown_restaurant(client):
    detail = client.get("/api/v2/restaurants/1")
    missing = client.get("/api/v2/restaurants/999")

    assert detail.status_code == 200
    body = detail.json()
    assert body["opening_hours"][0] == {"day_of_week": 0, "status": "open", "intervals": [[660, 1320]]}
    # 평가가 없는 글은 평가와 문장이 비어 있다
    assert [(post["sentiment"], post["text"]) for post in body["posts"]] == [
        ("만족", "국물이 진하고 면이 쫄깃하다는 후기예요."),
        (None, None),
    ]
    assert body["photo"] == {
        "small_url": "https://photos.test/g-1/small.jpg",
        "large_url": "https://photos.test/g-1/large.jpg",
        "author_name": "작성자 1",
        "author_uri": "https://maps.google.com/contrib/1",
        "google_maps_uri": "https://maps.google.com/photos/1",
    }
    assert missing.status_code == 404
    assert missing.json()["detail"] == "식당을 찾을 수 없습니다."
    # 식당 ID는 숫자다
    assert client.get("/api/v2/restaurants/abc").status_code == 422


def test_restaurant_review_samples(client, services):
    samples = client.get("/api/v2/restaurant-review-samples").json()

    assert samples == [
        {
            "restaurant_id": "1", "name": "식당 1", "prefecture": "Osaka", "category": "라멘", "sentiment": "만족",
            "text": "국물이 진하고 면이 쫄깃하다는 후기예요.", "post_url": "https://example.com/posts/2",
        }
    ]
    # 메인 화면에는 후기 12개를 고른다
    assert services.restaurants.review_sample_limits == [12]


def test_trip_photos_ask_places_then_meal_restaurants(client, services):
    document = scheduled_trip(client)["trip"]

    photos = client.get(f"/api/v2/trips/{document['id']}/photos").json()["photos"]

    [requested] = services.place_photos.requests
    places = list(dict.fromkeys(place["place_id"] for day in document["places"]["days"] for place in day["places"]))
    meal_restaurants = {
        meal["selected"]["restaurant"]["google_place_id"]
        for plan in document["routes"]["assigned_daily_plans"]
        for meal in plan["selected_meals"]
        if meal["selected"] is not None
    }
    # 장소 단계의 장소를 먼저, 동선·시간표의 식사 식당을 뒤에 묻고, 같은 장소는 한 번만 묻는다
    assert meal_restaurants
    assert requested[: len(places)] == places
    assert set(requested[len(places):]) == meal_restaurants - set(places)
    assert len(requested) == len(set(requested))
    # 숙소·공항은 묻지 않는다
    assert {"pid-hotel", "pid-kix"}.isdisjoint(requested)
    assert photos[places[0]]["small_url"] == f"https://photos.test/{places[0]}/small.jpg"


def test_trip_photos_of_empty_manual_trip_and_unknown_trip(client, services):
    trip_id = create_manual_trip(client)["trip"]["id"]

    assert client.get(f"/api/v2/trips/{trip_id}/photos").json() == {"photos": {}}
    assert services.place_photos.requests == [[]]
    missing = client.get(f"/api/v2/trips/{uuid4()}/photos")
    assert missing.status_code == 404
    assert missing.json()["detail"] == "여행을 찾을 수 없습니다."


# 음식점 후보 조회 기준 좌표와 반경
CANDIDATE_QUERY = {"latitude": 34.6687, "longitude": 135.5019, "radius_m": 2000}


def test_restaurant_candidates_judge_meal_fit(client, services):
    # 가짜 음식점은 11:00~22:00 영업이고, 2번은 영업시간 미확인
    services.restaurants.unknown_ids = frozenset({"2"})
    query = {**CANDIDATE_QUERY, "travel_date": "2027-01-15", "meal_minutes": 90}

    lunch = client.get("/api/v2/restaurant-candidates", params={**query, "meal_start": "12:00"})
    late_dinner = client.get("/api/v2/restaurant-candidates", params={**query, "meal_start": "21:00"})

    assert lunch.status_code == 200
    items = lunch.json()
    assert [(item["restaurant"]["restaurant_id"], item["distance_m"]) for item in items] == [
        ("1", 120.0), ("2", 450.0), ("3", 900.0),
    ]
    assert [item["restaurant"]["opening_intervals"] for item in items] == [[[660, 1320]], None, [[660, 1320]]]
    assert [item["meal_fit"] for item in items] == ["open", "unknown", "open"]
    # 22:30에 끝나는 식사는 22:00에 닫는 식당에서 할 수 없다
    assert [item["meal_fit"] for item in late_dinner.json()] == ["closed", "unknown", "closed"]
    # 요청한 반경으로 조회하고, 묶음을 주지 않으면 식사 후보다
    assert services.restaurants.radius_queries[-1] == (34.6687, 135.5019, 2000, "meal")


def test_restaurant_candidates_include_visit_stats(client):
    # 식당 고르기 창 카드에 보여 줄 게시글·후기 수와 사진 주소(식당 둘러보기 목록과 같은 값)를 붙인다
    items = client.get("/api/v2/restaurant-candidates", params=CANDIDATE_QUERY).json()

    assert [(item["post_count"], item["review_count"], item["photo_url"]) for item in items] == [
        (2, 1, "https://photos.test/g-1/small.jpg"), (1, 0, None), (1, 0, None),
    ]
    assert items[0]["sentiment_counts"] == {"만족": 1, "보통": 0, "불만족": 0}


@pytest.mark.parametrize("group", ["restaurant", "cafe"])
def test_restaurant_candidates_query_group(client, services, group):
    # 직접 일정의 주변 식당(바 포함)·주변 카페 창은 묶음을 정해 조회한다
    response = client.get("/api/v2/restaurant-candidates", params={**CANDIDATE_QUERY, "group": group})

    assert response.status_code == 200
    assert services.restaurants.radius_queries[-1] == (34.6687, 135.5019, 2000, group)


def test_restaurant_candidates_without_date_skip_hours(client, services):
    response = client.get("/api/v2/restaurant-candidates", params=CANDIDATE_QUERY)

    assert response.status_code == 200
    assert [(item["restaurant"]["opening_intervals"], item["meal_fit"]) for item in response.json()] == [
        (None, None), (None, None), (None, None),
    ]
    assert services.restaurants.hour_queries == []


@pytest.mark.parametrize(
    "params",
    [
        # 반경은 1~3,000m(반경 조회 DB 함수의 상한)
        {**CANDIDATE_QUERY, "radius_m": 0},
        {**CANDIDATE_QUERY, "radius_m": 3001},
        {**CANDIDATE_QUERY, "latitude": 91},
        # 식사 시작 시각과 소요 시간은 함께 보낸다
        {**CANDIDATE_QUERY, "travel_date": "2027-01-15", "meal_start": "12:00"},
        # 식사 판정에는 여행 날짜가 필요하다
        {**CANDIDATE_QUERY, "meal_start": "12:00", "meal_minutes": 90},
        # 후보 묶음은 식사 후보·주변 식당·주변 카페만 있다(예전 카페·바 묶음도 없다)
        {**CANDIDATE_QUERY, "group": "dessert"},
        {**CANDIDATE_QUERY, "group": "cafe_bar"},
    ],
)
def test_restaurant_candidates_reject_invalid_query(client, services, params):
    assert client.get("/api/v2/restaurant-candidates", params=params).status_code == 422
    assert services.restaurants.radius_queries == []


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
    trips.create_run(UUID(trip_id), "routes", None, 2, None)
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

    # ① 확인 단계에서는 동선을 고칠 수 없다
    later = edit_routes(client, trip_id, 2, [])
    assert (later.status_code, later.json()["detail"]) == (409, "아직 확인할 차례가 아닌 단계는 수정할 수 없습니다.")
    stale = edit(client, trip_id, 1, "places", places)
    assert (stale.status_code, stale.json()["detail"]) == (409, STALE_REVISION_ERROR)
    # 장소 문서 형식이 아니면 받지 않는다
    assert edit(client, trip_id, 2, "places", {"hotel_info": {}}).status_code == 422

    trips.create_run(UUID(trip_id), "routes", None, 2, None)
    active = edit(client, trip_id, 2, "places", places)
    assert (active.status_code, active.json()["detail"]) == (409, ACTIVE_RUN_ERROR)
    # 거절한 요청은 문서를 바꾸지 않는다
    assert trips.get_trip(UUID(trip_id)).revision == 2


def test_edit_places_rejects_invalid_document(client, trips):
    # A 결과: 1일차 도톤보리, 2일차 오사카성(요청 장소 R1)·구로몬 시장·신사이바시, 3일차 에비스바시, 공항은 간사이
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]

    def rejected(change) -> str:
        # 장소 문서를 고쳐 저장을 요청하고 거절 이유를 돌려준다
        places = copy.deepcopy(trip["trip"]["places"])
        change(places)
        response = edit(client, trip_id, 2, "places", places)
        assert response.status_code == 422
        return response.json()["detail"]

    # 일차가 빠졌거나 순서가 다른 경우
    assert rejected(lambda places: places["days"].pop()) == "모든 일차의 관광지를 일차 순서대로 한 번씩 넣어 주세요."
    assert rejected(lambda places: places["days"].reverse()) == "모든 일차의 관광지를 일차 순서대로 한 번씩 넣어 주세요."
    # 2일차 오사카성을 3일차에도 넣은 경우
    assert rejected(
        lambda places: places["days"][2]["places"].append(places["days"][1]["places"][0]),
    ) == "같은 장소가 두 번 들어 있습니다: 오사카성"
    # 요청 장소 번호를 다른 장소에 붙이거나 없는 번호를 붙인 경우
    assert rejected(
        lambda places: places["days"][0]["places"][0].update(request_id="R1"),
    ) == "요청 장소 번호가 요청한 장소와 맞지 않습니다: 도톤보리"
    assert rejected(
        lambda places: places["days"][2]["places"][0].update(request_id="R9"),
    ) == "요청 장소 번호가 요청한 장소와 맞지 않습니다: 에비스바시"
    assert rejected(
        lambda places: places["arrival_airport"].update(place_id="pid-unknown", place_name="없는 공항"),
    ) == "공항 목록에 없는 공항입니다: 없는 공항"
    # B가 쓰는 숙소를 비운 경우
    assert rejected(lambda places: places.update(hotel=None)) == "AI로 만든 여행은 숙소와 입국·출국 공항을 비울 수 없습니다."
    # 거절한 요청은 문서를 바꾸지 않는다
    assert trips.get_trip(UUID(trip_id)).revision == 2


def test_edit_places_rejects_place_on_move_only_day(client, services):
    # 21:00 입국이라 1일차는 이동만 하는 날. 관광지 계획은 2·3일차만 받는다
    def respond(prompt: str) -> dict:
        response = place_planning_response(prompt)
        response["day_place_plans"] = [plan for plan in response["day_place_plans"] if plan["day"] != 1]
        return response

    services.llm.responses["place_planning"] = respond
    created = client.post("/api/v2/trips", json=trip_payload(entry_time="21:00")).json()
    trip = restore(client, created["trip"]["id"])
    places = trip["trip"]["places"]
    places["days"][0]["places"].append(places["days"][2]["places"].pop())

    response = edit(client, trip["trip"]["id"], 2, "places", places)

    assert (response.status_code, response.json()["detail"]) == (422, "이동만 하는 날에는 관광지를 넣을 수 없습니다: 1일차")


def test_edit_places_keeps_blank_activity_and_ai_notes(client):
    trip = create_trip(client)
    places = copy.deepcopy(trip["trip"]["places"])
    # 활동을 지우고, 편집 대상이 아닌 A의 기록은 비워 보낸다
    places["days"][0]["places"][0]["planned_activity"] = "  "
    places["ai_notes"] = None

    saved = edit(client, trip["trip"]["id"], 2, "places", places).json()["trip"]["places"]

    # 비운 관광지 활동은 빈 칸 그대로 저장하고, 동선을 만들 때 AI가 채운다
    assert saved["days"][0]["places"][0]["planned_activity"] == ""
    assert saved["ai_notes"] == trip["trip"]["places"]["ai_notes"]


def test_saving_places_limits_texts_and_places_per_day(client, trips):
    trip_id = create_manual_trip(client)["trip"]["id"]
    spot = attraction("Dotonbori, Osaka")

    def save(places: list[dict], **document) -> tuple[int, str | None]:
        # 1일차 장소(와 숙소)를 저장하고 상태와 거절 이유를 돌려준다
        revision = trips.get_trip(UUID(trip_id)).revision
        response = save_places(client, trip_id, revision, {"days": [{"day": 1, "places": places}], **document})
        return response.status_code, response.json().get("detail")

    # 활동은 150자, 이름·도시는 200자, 주소는 300자, 하루 장소는 20곳까지 받는다
    longest = {**spot, "planned_activity": "가" * 150, "place_name": "나" * 200, "city": "다" * 200, "address": "라" * 300}
    assert save([{**longest, "place_id": f"pid-{number}"} for number in range(20)]) == (200, None)

    assert save([{**spot, "planned_activity": "가" * 151}]) == (422, "할 일은 150자까지 적을 수 있어요: 도톤보리")
    too_long = (422, "이름이나 주소가 너무 긴 장소가 있어요.")
    for fields in ({"place_name": "가" * 201}, {"city": "가" * 201}, {"address": "가" * 301}):
        assert save([{**spot, **fields}]) == too_long, fields
    assert save([spot], hotel={**PLACES["난바역 주변 호텔"], "place_name": "가" * 201}) == too_long
    assert save([{**spot, "place_id": f"pid-{number}"} for number in range(21)]) == (
        422, "하루에 장소는 20곳까지 넣을 수 있어요: 1일차",
    )


def test_long_ai_activity_is_kept_until_it_is_edited(client, services):
    # AI가 1일차 도톤보리의 활동을 160자로 쓴 경우
    def respond(prompt: str) -> dict:
        response = place_planning_response(prompt)
        response["day_place_plans"][0]["places"][0]["planned_activity"] = "가" * 160
        return response

    services.llm.responses["place_planning"] = respond
    trip = create_trip(client)
    trip_id, places = trip["trip"]["id"], trip["trip"]["places"]
    assert places["days"][0]["places"][0]["planned_activity"] == "가" * 160

    # 그대로 두면 다른 곳을 고쳐 저장할 수 있고, 고칠 때는 150자 안으로 줄여야 한다
    places["days"][2]["places"][0]["planned_activity"] = "다리 위에서 사진을 찍어요"
    assert edit(client, trip_id, 2, "places", places).status_code == 200
    places["days"][0]["places"][0]["planned_activity"] = "가" * 159
    response = edit(client, trip_id, 3, "places", places)
    assert (response.status_code, response.json()["detail"]) == (422, "할 일은 150자까지 적을 수 있어요: 도톤보리")


def test_confirm_places_recalculates_only_changed_days(client, services):
    trip = create_trip(client)
    confirm(client, trip, "places")
    trip = restore(client, trip["trip"]["id"])
    # 동선을 만든 뒤 장소를 고치기 전에는 바뀐 날을 계산하지 않는다
    assert trip["changed_days"] is None
    places = trip["trip"]["places"]
    # 2일차 신사이바시를 1일차로 옮긴다
    places["days"][0]["places"].append(places["days"][1]["places"].pop())

    edited = edit(client, trip["trip"]["id"], 3, "places", places).json()
    assert edited["changed_days"] == [1, 2]

    services.llm.prompts["route_optimization"].clear()
    response = confirm(client, edited, "places")

    assert response.status_code == 202
    assert response.json()["run"]["days"] == [1, 2]
    # 바뀐 1·2일차만 동선을 다시 짠다
    assert len(services.llm.prompts["route_optimization"]) == 2
    trip = restore(client, trip["trip"]["id"])
    assert (trip["trip"]["stage"], trip["trip"]["revision"], trip["status"], trip["changed_days"]) == (
        "routes", 5, "review", None,
    )


def test_swapping_days_recalculates_both_days_with_their_own_weekday(client, services):
    trip = create_trip(client)
    confirm(client, trip, "places")
    trip = restore(client, trip["trip"]["id"])
    places = trip["trip"]["places"]
    # 1일차(금요일)와 2일차(토요일)의 관광지를 통째로 맞바꾼다. 날짜는 그대로다
    first, second = places["days"][0]["places"], places["days"][1]["places"]
    places["days"][0]["places"], places["days"][1]["places"] = second, first

    edited = edit(client, trip["trip"]["id"], 3, "places", places).json()
    assert edited["changed_days"] == [1, 2]

    services.llm.prompts["route_optimization"].clear()
    confirm(client, edited, "places")

    # 옮겨 간 관광지는 새 날짜의 요일 영업시간으로 다시 계산한다
    prompts = services.llm.prompts["route_optimization"]
    friday = next(prompt for prompt in prompts if "여행 날짜: 2027-01-15" in prompt)
    saturday = next(prompt for prompt in prompts if "여행 날짜: 2027-01-16" in prompt)
    assert second[0]["place_name"] in friday
    assert "해당 요일 정규 영업시간: 금요일" in friday and "토요일" not in friday
    assert first[0]["place_name"] in saturday
    assert "해당 요일 정규 영업시간: 토요일" in saturday and "금요일" not in saturday


def test_confirm_places_without_changed_days_keeps_routes(client, trips):
    trip = create_trip(client)
    confirm(client, trip, "places")
    trip = restore(client, trip["trip"]["id"])
    route_run_id, run_count = trip["run"]["id"], len(trips.runs)

    # 고쳤다가 되돌려 저장해 장소가 동선을 만들 때와 같다
    edited = edit(client, trip["trip"]["id"], 3, "places", trip["trip"]["places"]).json()
    assert (edited["trip"]["stage"], edited["changed_days"]) == ("places", [])

    response = confirm(client, edited, "places")

    # 동선을 다시 만들지 않고 문서 단계만 동선으로 넘긴다. 응답의 실행은 지금 동선을 만든 실행이다
    assert response.status_code == 200
    kept = response.json()
    assert (kept["trip"]["stage"], kept["trip"]["revision"], kept["status"], kept["run"]["id"]) == (
        "routes", 5, "review", route_run_id,
    )
    assert kept["trip"]["routes"] == trip["trip"]["routes"]
    assert len(trips.runs) == run_count

    # 이미 동선 단계이면 아무것도 바꾸지 않는다
    again = confirm(client, kept, "places")
    assert (again.status_code, again.json()["trip"]["revision"]) == (200, 5)


def route_failed_trip(client, services) -> dict:
    # 2일차 동선 최적화가 실패한 여행(revision 3)을 복원한 결과. 이후 동선 최적화는 성공한다
    services.llm.responses["route_optimization"] = fail_second_day_route
    trip = create_trip(client)
    confirm(client, trip, "places")
    services.llm.responses["route_optimization"] = route_optimization_response
    return restore(client, trip["trip"]["id"])


def test_confirm_places_recalculates_failed_route_days(client, services):
    trip = route_failed_trip(client, services)
    # 장소를 그대로 저장해 [이 장소로 동선 만들기]를 누를 수 있게 한다
    edited = edit(client, trip["trip"]["id"], 3, "places", trip["trip"]["places"]).json()
    # 장소는 그대로지만 동선이 실패한 2일차는 다시 만들 날이다
    assert edited["changed_days"] == [2]

    response = confirm(client, edited, "places")

    assert (response.status_code, response.json()["run"]["days"]) == (202, [2])
    trip = restore(client, trip["trip"]["id"])
    routes = trip["trip"]["routes"]
    assert (trip["trip"]["stage"], routes["failed_route_days"]) == ("routes", [])
    assert [plan["daily_input"]["day"] for plan in routes["assigned_daily_plans"]] == [1, 2, 3]


def test_confirm_places_with_days_adds_changed_days(client, services):
    trip = route_failed_trip(client, services)
    places = trip["trip"]["places"]
    places["days"][2]["places"][0]["planned_activity"] = "야경 감상"
    edited = edit(client, trip["trip"]["id"], 3, "places", places).json()

    # 3일차 장소를 고친 뒤 실패한 2일차만 다시 만들어 달라고 확정한다.
    # 2일차만 만들고 동선 단계로 넘어가면 3일차 편집이 동선에 반영되지 않은 채 남으므로 3일차도 함께 만든다
    response = confirm(client, edited, "places", days=[2])

    assert (response.status_code, response.json()["run"]["days"]) == (202, [2, 3])
    trip = restore(client, trip["trip"]["id"])
    third_day = trip["trip"]["routes"]["assigned_daily_plans"][2]["daily_input"]
    assert (trip["trip"]["stage"], third_day["day"], third_day["stops"][0]["planned_activity"]) == (
        "routes", 3, "야경 감상",
    )


def test_confirm_routes_recalculates_only_changed_days(client, services):
    trip = scheduled_trip(client)
    before = trip["trip"]["schedule"]
    places = trip["trip"]["places"]
    # 2일차 신사이바시를 1일차로 옮기고 바뀐 1·2일차 동선만 다시 짠다
    places["days"][0]["places"].append(places["days"][1]["places"].pop())
    edited = edit(client, trip["trip"]["id"], 4, "places", places).json()
    confirm(client, edited, "places")
    trip = restore(client, trip["trip"]["id"])
    # 시간표가 지금 동선을 반영하지 않는 날
    assert (trip["trip"]["stage"], trip["changed_days"]) == ("routes", [1, 2])
    services.transit.calls.clear()

    response = confirm(client, trip, "routes")

    assert response.status_code == 202
    assert response.json()["run"]["days"] == [1, 2]
    # 1·2일차 구간만 다시 조회하고 3일차 시간표는 그대로 둔다
    assert {departure_at.date() for _, _, departure_at in services.transit.calls} == {
        date(2027, 1, 15), date(2027, 1, 16),
    }
    trip = restore(client, trip["trip"]["id"])
    assert (trip["trip"]["stage"], trip["trip"]["revision"], trip["status"]) == ("schedule", 7, "done")
    assert trip["trip"]["schedule"]["daily_routes"][2] == before["daily_routes"][2]


def test_confirm_routes_without_changed_days_keeps_schedule(client, trips):
    trip = scheduled_trip(client)
    schedule_run_id, run_count = trip["run"]["id"], len(trips.runs)
    # 장소를 되돌려 저장하고 확정해, 동선을 다시 만들지 않고 동선 단계로 돌아온다
    edited = edit(client, trip["trip"]["id"], 4, "places", trip["trip"]["places"]).json()
    routes_stage = confirm(client, edited, "places").json()
    assert (routes_stage["trip"]["stage"], routes_stage["changed_days"]) == ("routes", [])

    response = confirm(client, routes_stage, "routes")

    # 시간표를 다시 만들지 않고 문서 단계만 시간표로 넘긴다. 응답의 실행은 지금 시간표를 만든 실행이다
    assert response.status_code == 200
    kept = response.json()
    assert (kept["trip"]["stage"], kept["trip"]["revision"], kept["status"], kept["run"]["id"]) == (
        "schedule", 7, "done", schedule_run_id,
    )
    assert kept["trip"]["schedule"] == trip["trip"]["schedule"]
    assert len(trips.runs) == run_count


def test_confirm_routes_drops_schedule_of_day_without_route_plan(client, services):
    trip = scheduled_trip(client)
    # 2일차 동선을 다시 짜다 실패해, 예전 2일차 시간표만 남는다
    services.llm.responses["route_optimization"] = fail_second_day_route
    confirm(client, trip, "places", days=[2])
    trip = restore(client, trip["trip"]["id"])
    assert (trip["trip"]["stage"], trip["changed_days"]) == ("routes", [2])
    services.transit.calls.clear()

    response = confirm(client, trip, "routes")

    # 동선 계획이 있는 날이 있어 확정할 수 있고, 2일차는 교통 조회 없이 예전 시간표만 지운다
    assert (response.status_code, response.json()["run"]["days"]) == (202, [2])
    assert services.transit.calls == []
    trip = restore(client, trip["trip"]["id"])
    assert (trip["trip"]["stage"], trip["status"]) == ("schedule", "done")
    assert [route["day"] for route in trip["trip"]["schedule"]["daily_routes"]] == [1, 3]


def test_confirm_routes_with_days_adds_changed_days(client, services, monkeypatch):
    # 3일차 교통 조회가 실패해 3일차 시간표가 없는 여행
    lookup = services.transit.lookup

    def failing_lookup(origin, destination, departure_at):
        if departure_at.date() == date(2027, 1, 17):
            raise RuntimeError("교통 조회 오류")
        return lookup(origin, destination, departure_at)

    monkeypatch.setattr(services.transit, "lookup", failing_lookup)
    trip = scheduled_trip(client)
    monkeypatch.undo()
    assert [failure["day"] for failure in trip["trip"]["schedule"]["failed_schedule_days"]] == [3]
    # 2일차 점심을 식당 없이 바꿔 저장한다
    days = route_days(trip["trip"]["routes"])
    days[1]["meals"][0]["restaurant"] = None
    edited = edit_routes(client, trip["trip"]["id"], 4, days).json()
    assert edited["changed_days"] == [2, 3]
    services.transit.calls.clear()

    # 실패한 3일차 시간표만 다시 만들어 달라고 확정해도 동선을 고친 2일차 시간표를 함께 만든다
    response = confirm(client, edited, "routes", days=[3])

    assert (response.status_code, response.json()["run"]["days"]) == (202, [2, 3])
    assert {departure_at.date() for _, _, departure_at in services.transit.calls} == {
        date(2027, 1, 16), date(2027, 1, 17),
    }
    trip = restore(client, trip["trip"]["id"])
    assert (trip["trip"]["stage"], trip["status"], trip["changed_days"]) == ("schedule", "done", None)
    assert [route["day"] for route in trip["trip"]["schedule"]["daily_routes"]] == [1, 2, 3]


def test_retry_reruns_interrupted_route_run(client, trips):
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]
    # 확정한 B 실행이 서버 재시작으로 멈춘 경우
    run = trips.create_run(UUID(trip_id), "routes", None, 2, None)
    trips.fail_run_if_active(run.id, INTERRUPTED_RUN_ERROR)
    assert restore(client, trip_id)["status"] == "failed"

    response = client.post(f"/api/v2/trips/{trip_id}/runs/{run.id}/retry", json={"revision": 2})

    assert response.status_code == 202
    trip = restore(client, trip_id)
    assert (trip["trip"]["stage"], trip["trip"]["revision"], trip["status"]) == ("routes", 3, "review")


def test_run_left_running_by_record_error_fails_on_next_poll(client, trips, monkeypatch):
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]

    # 장소를 확정해 시작한 B 실행이 결과를 저장하다 DB 오류로 끝나 실행 중으로 남는다
    def raise_db_error(run, result):
        raise RuntimeError("DB 연결 끊김")

    monkeypatch.setattr(trips, "save_run_result", raise_db_error)
    run_id = confirm(client, trip, "places").json()["run"]["id"]
    # DB가 다시 살아났다
    monkeypatch.undo()
    assert trips.runs[UUID(run_id)].status == "running"

    # 다음 진행 조회에서 실패로 바뀌어 화면이 실패 이유와 다시 시도를 보여 준다
    polled = client.get(f"/api/v2/trips/{trip_id}/runs/{run_id}").json()
    assert (polled["status"], polled["error"]) == ("failed", RUN_RECORD_ERROR)
    assert restore(client, trip_id)["status"] == "failed"

    response = client.post(f"/api/v2/trips/{trip_id}/runs/{run_id}/retry", json={"revision": 2})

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
    run = trips.create_run(UUID(trip_id), "routes", None, 2, None)
    trips.fail_run_if_active(run.id, INTERRUPTED_RUN_ERROR)
    edit(client, trip_id, 2, "places", trip["trip"]["places"])

    assert restore(client, trip_id)["status"] == "review"
    assert client.post(f"{runs_url}/{run.id}/retry", json={"revision": 3}).status_code == 409


def save_places(client, trip_id: str, revision: int, places: dict, **fields):
    return client.patch(
        f"/api/v2/trips/{trip_id}",
        json={"revision": revision, "stage": "places", "result": places, **fields},
    )


def manual_draft(day_count: int = 1, **fields) -> dict:
    # 화면의 직접 일정 초안(오사카, 일차별 빈 장소). 날짜는 fields로 정한다
    return {"prefecture": "오사카", "places": {"days": empty_days(day_count)}, **fields}


def create_manual_trip(client) -> dict:
    # 오사카 직접 일정. 날짜·숙소·공항을 정하지 않은 1일차 하나짜리 초안을 저장해 만든다
    return client.post("/api/v2/trips/manual", json=manual_draft()).json()


def empty_days(count: int) -> list[dict]:
    return [{"day": day, "places": []} for day in range(1, count + 1)]


def airport_info(services, code: str) -> dict:
    # 공항 목록의 공항을 장소 문서의 공항 형태로 바꾼다
    airport = next(airport for airport in services.airports.list_candidates() if airport.airport_code == code)
    return airport.model_dump(exclude={"airport_code"})


def test_create_manual_trip_saves_draft_without_run(client, trips, services):
    # 초안: 날짜를 정하지 않은 2일, 1일차 도톤보리, 숙소와 입국 공항
    draft = manual_draft(2)
    draft["places"]["days"][0]["places"].append(attraction("Dotonbori, Osaka"))
    draft["places"]["hotel"] = PLACES["난바역 주변 호텔"]
    draft["places"]["arrival_airport"] = airport_info(services, "KIX")

    response = client.post("/api/v2/trips/manual", json=draft)

    assert response.status_code == 201
    created = response.json()
    trip = created["trip"]
    # 실행 없이 장소 단계로 시작하고, 초안의 장소 문서를 그대로 저장한다
    assert (trip["mode"], trip["stage"], trip["revision"], created["run"], created["status"]) == (
        "manual", "places", 1, None, "review",
    )
    places = trip["places"]
    assert [[place["place_id"] for place in day["places"]] for day in places["days"]] == [["pid-dotonbori"], []]
    assert (places["hotel"]["place_id"], places["arrival_airport"]["place_id"], places["departure_airport"]) == (
        "pid-hotel", "pid-kix", None,
    )
    assert places["ai_notes"] is None
    # 날짜도 정하지 않았고, 입출국 시각(AI 설정)이 없어 일차 정보를 계산하지 않는다
    assert trip["input"] == {
        "prefecture": "오사카", "entry_date": None, "departure_date": None, "ai_settings": None,
    }
    assert (created["trip_days"], trips.runs) == (None, {})

    # 새로고침해도 실행 없이 복원한다
    restored = restore(client, trip["id"])
    assert (restored["run"], restored["status"], restored["trip_days"], restored["changed_days"]) == (
        None, "review", None, None,
    )


def test_create_manual_trip_checks_draft(client, trips, services):
    def rejected(draft: dict) -> str:
        # 초안으로 만들기를 요청하고 거절 이유를 돌려준다
        response = client.post("/api/v2/trips/manual", json=draft)
        assert response.status_code == 422
        return response.json()["detail"]

    # 날짜를 정했으면 그 기간만큼 일차가 있어야 한다
    dated = client.post("/api/v2/trips/manual", json=manual_draft(3, entry_date="2027-01-15", departure_date="2027-01-17"))
    assert [day["day"] for day in dated.json()["trip"]["places"]["days"]] == [1, 2, 3]
    assert rejected(manual_draft(2, entry_date="2027-01-15", departure_date="2027-01-17")) == (
        "모든 일차의 관광지를 일차 순서대로 한 번씩 넣어 주세요."
    )

    # 입국일만 정했거나 지역이 비었거나 화면에 없는 지역이면 받지 않는다
    assert rejected(manual_draft(entry_date="2027-01-15")) == "입국일과 출국일은 함께 정해야 합니다."
    for prefecture in ("", "서울"):
        rejected(manual_draft(prefecture=prefecture))
    # 날짜를 정하지 않았으면 1일부터 최대 8일까지다
    for day_count in (0, 9):
        assert rejected(manual_draft(day_count)) == "직접 일정은 1일부터 최대 8일까지 만들 수 있습니다."

    # 같은 장소를 두 번 넣었거나, 요청 장소 번호를 붙였거나, 공항 목록에 없는 공항이면 받지 않는다(장소 저장과 같은 규칙)
    twice = manual_draft(2)
    for day in twice["places"]["days"]:
        day["places"].append(attraction("Dotonbori, Osaka"))
    assert rejected(twice) == "같은 장소가 두 번 들어 있습니다: 도톤보리"
    requested = manual_draft()
    requested["places"]["days"][0]["places"].append({**attraction("Dotonbori, Osaka"), "request_id": "R1"})
    assert rejected(requested) == "요청 장소 번호가 요청한 장소와 맞지 않습니다: 도톤보리"
    unknown = manual_draft()
    unknown["places"]["arrival_airport"] = {**airport_info(services, "ITM"), "place_id": "pid-unknown", "place_name": "없는 공항"}
    assert rejected(unknown) == "공항 목록에 없는 공항입니다: 없는 공항"
    assert len(trips.trips) == 1


def test_manual_trip_without_dates_saves_days_and_places(client):
    trip = create_manual_trip(client)
    trip_id, places = trip["trip"]["id"], trip["trip"]["places"]
    # 빈 날 둘을 뒤에 더하고 1일차에 도톤보리를 넣는다
    places["days"] = empty_days(3)
    places["days"][0]["places"].append(
        {**PLACES["Dotonbori, Osaka"], "city": None, "planned_activity": "", "request_id": None}
    )

    response = save_places(client, trip_id, 1, places)

    assert response.status_code == 200
    saved = response.json()
    # 날짜를 정하지 않은 일정은 장소 문서의 일차 수대로 저장하고 여행 입력은 그대로다
    assert (saved["trip"]["revision"], saved["trip"]["input"], saved["trip_days"]) == (
        2, {"prefecture": "오사카", "entry_date": None, "departure_date": None, "ai_settings": None},
        None,
    )
    assert [len(day["places"]) for day in saved["trip"]["places"]["days"]] == [1, 0, 0]
    assert saved["trip"]["places"]["days"][0]["places"][0]["planned_activity"] == ""

    # 일차는 1일부터 최대 8일까지다
    for day_count in (0, 9):
        rejected = save_places(client, trip_id, 2, {**places, "days": empty_days(day_count)})
        assert (rejected.status_code, rejected.json()["detail"]) == (
            422, "직접 일정은 1일부터 최대 8일까지 만들 수 있습니다.",
        )


def test_manual_trip_saves_chosen_hotel_and_airports(client, services):
    trip = create_manual_trip(client)
    trip_id, places = trip["trip"]["id"], trip["trip"]["places"]
    # 숙소와 입국 공항만 고르고 출국 공항은 아직 비워 둔다
    places["hotel"] = PLACES["난바역 주변 호텔"]
    places["arrival_airport"] = airport_info(services, "KIX")

    response = save_places(client, trip_id, 1, places)

    assert response.status_code == 200
    saved = response.json()["trip"]["places"]
    assert (saved["hotel"]["place_id"], saved["arrival_airport"]["place_id"], saved["departure_airport"]) == (
        "pid-hotel", "pid-kix", None,
    )

    # 고른 공항은 공항 목록에 있어야 한다
    places["departure_airport"] = {**airport_info(services, "ITM"), "place_id": "pid-unknown", "place_name": "없는 공항"}
    unknown = save_places(client, trip_id, 2, places)
    assert (unknown.status_code, unknown.json()["detail"]) == (422, "공항 목록에 없는 공항입니다: 없는 공항")


def test_manual_trip_saves_dates_with_days_of_period(client):
    trip = create_manual_trip(client)
    trip_id, places = trip["trip"]["id"], trip["trip"]["places"]
    # 날짜를 2박 3일로 정하면서 일차를 기간만큼 맞춘다
    places["days"] = empty_days(3)

    response = save_places(
        client, trip_id, 1, places, trip_dates={"entry_date": "2027-01-15", "departure_date": "2027-01-17"},
    )

    assert response.status_code == 200
    saved = response.json()
    assert saved["trip"]["input"] == {
        "prefecture": "오사카", "entry_date": "2027-01-15", "departure_date": "2027-01-17", "ai_settings": None,
    }
    assert [day["day"] for day in saved["trip"]["places"]["days"]] == [1, 2, 3]
    # 날짜를 정해도 입출국 시각이 없어 일차 정보를 계산하지 않는다
    assert saved["trip_days"] is None

    # 날짜가 있는 일정은 일차만 더할 수 없고, 출국일을 함께 늦춰야 한다
    places["days"] = empty_days(4)
    mismatch = save_places(client, trip_id, 2, places)
    assert (mismatch.status_code, mismatch.json()["detail"]) == (422, "모든 일차의 관광지를 일차 순서대로 한 번씩 넣어 주세요.")
    extended = save_places(
        client, trip_id, 2, places, trip_dates={"entry_date": "2027-01-15", "departure_date": "2027-01-18"},
    )
    assert (extended.status_code, extended.json()["trip"]["input"]["departure_date"]) == (200, "2027-01-18")


def test_manual_trip_rejects_invalid_dates_and_confirm(client):
    trip = create_manual_trip(client)
    trip_id, places = trip["trip"]["id"], trip["trip"]["places"]

    def rejected(entry_date: str, departure_date: str, day_count: int) -> str:
        # 날짜와 그만큼의 일차로 저장을 요청하고 거절 이유를 돌려준다
        response = save_places(
            client, trip_id, 1, {**places, "days": empty_days(day_count)},
            trip_dates={"entry_date": entry_date, "departure_date": departure_date},
        )
        assert response.status_code == 422
        return response.json()["detail"]

    # 출국일이 입국일보다 앞이거나 최대 기간(7박 8일)을 넘는 경우
    assert rejected("2027-01-17", "2027-01-15", 1) == "출국일은 입국일보다 앞일 수 없습니다."
    assert rejected("2027-01-15", "2027-01-23", 9) == "여행 기간은 최대 7박 8일입니다."
    # 정한 기간과 장소 문서의 일차 수가 맞지 않는 경우
    assert rejected("2027-01-15", "2027-01-17", 1) == "모든 일차의 관광지를 일차 순서대로 한 번씩 넣어 주세요."

    # AI 설정(날짜를 정한 뒤에 받는다)을 정하지 않은 직접 일정은 AI로 동선을 만들 수 없다.
    # 날짜·숙소·공항처럼 빠진 것은 AI 창이 미리 확인해 알려 준다
    confirmed = confirm(client, trip, "places")
    assert (confirmed.status_code, confirmed.json()["detail"]) == (
        422, "AI로 동선을 만들려면 입출국 시각과 페이스를 정해 주세요.",
    )
    assert restore(client, trip_id)["trip"]["revision"] == 1


def manual_ai_settings(**fields) -> dict:
    # 직접 일정 AI 창의 값: 10:00 입국, 18:00 출국(16:00 공항 도착 마감), 09:00 시작, 빼곡
    return {"entry_time": "10:00", "departure_time": "18:00", "daily_start_time": "09:00", "pace": "빼곡", **fields}


def attraction(search_name: str) -> dict:
    # 가짜 검색 결과를 장소 문서의 관광지로
    return {**PLACES[search_name], "city": None, "planned_activity": "", "request_id": None}


def manual_ai_days() -> list[list[dict]]:
    # 1일차 도톤보리와 DB 식당 1, 2일차 구로몬 시장·신사이바시와 지도에서 고른 카페·식당, 3일차 에비스바시
    return [
        [attraction("Dotonbori, Osaka"), place_item("g-1", "식당 1", kind="restaurant", restaurant_id="1", category="라멘")],
        [
            attraction("Kuromon Market, Osaka"),
            attraction("Shinsaibashi, Osaka"),
            place_item("pid-cafe", "지도에서 고른 카페", kind="cafe"),
            place_item("pid-map-r", "지도에서 고른 식당", kind="restaurant"),
        ],
        [attraction("Ebisubashi, Osaka")],
    ]


def ready_manual_trip(client, services, days: list[list[dict]], ai_settings: dict | None = None) -> dict:
    # 날짜(2027-01-15부터 days의 일차 수만큼)·난바 호텔·간사이 공항을 정한 오사카 직접 일정에 일차별 장소(와 AI 설정)를 넣고 복원한 결과
    created = client.post(
        "/api/v2/trips/manual",
        json=manual_draft(len(days), entry_date="2027-01-15", departure_date=f"2027-01-{14 + len(days)}"),
    ).json()
    trip_id, places = created["trip"]["id"], created["trip"]["places"]
    places["hotel"] = PLACES["난바역 주변 호텔"]
    places["arrival_airport"] = airport_info(services, "KIX")
    places["departure_airport"] = airport_info(services, "KIX")
    places["days"] = [{"day": day, "places": items} for day, items in enumerate(days, start=1)]
    fields = {} if ai_settings is None else {"ai_settings": ai_settings}
    response = save_places(client, trip_id, 1, places, **fields)
    assert response.status_code == 200, response.json()
    return restore(client, trip_id)


def test_manual_trip_saves_ai_settings(client, services):
    trip = ready_manual_trip(client, services, [[], [], []], manual_ai_settings())

    assert trip["trip"]["input"]["ai_settings"] == {
        "entry_time": "10:00:00", "departure_time": "18:00:00", "daily_start_time": "09:00:00", "pace": "빼곡",
    }

    # AI 설정은 날짜를 정한 직접 일정만 받는다
    undated = create_manual_trip(client)
    rejected = save_places(client, undated["trip"]["id"], 1, undated["trip"]["places"], ai_settings=manual_ai_settings())
    assert (rejected.status_code, rejected.json()["detail"]) == (422, "AI 설정을 정하기 전에 여행 날짜를 정해 주세요.")

    # 당일 여행에서 시각이 기간과 맞지 않으면 받지 않는다
    day_trip = client.post(
        "/api/v2/trips/manual", json=manual_draft(entry_date="2027-01-15", departure_date="2027-01-15"),
    ).json()
    for settings, reason in (
        (manual_ai_settings(entry_time="15:00", departure_time="09:00"), "출국 일시는 입국 일시보다 늦어야 합니다."),
        (
            manual_ai_settings(entry_time="15:00", departure_time="16:00"),
            "입국 1시간 뒤부터 출국 2시간 전까지 활동할 수 있는 시간이 없어 일정을 만들 수 없습니다.",
        ),
    ):
        rejected = save_places(client, day_trip["trip"]["id"], 1, day_trip["trip"]["places"], ai_settings=settings)
        assert (rejected.status_code, rejected.json()["detail"]) == (422, reason)

    # AI 계획은 AI 설정을 보낼 수 없다(입출국 시각·페이스는 여행 입력에 있다)
    ai_trip = create_trip(client)
    rejected = save_places(client, ai_trip["trip"]["id"], 2, ai_trip["trip"]["places"], ai_settings=manual_ai_settings())
    assert (rejected.status_code, rejected.json()["detail"]) == (422, "AI 설정은 직접 만든 일정에서만 보낼 수 있습니다.")


def test_manual_trip_confirm_blocks_until_ai_can_run(client, services, trips):
    def blocked(trip: dict) -> tuple[int, str]:
        response = confirm(client, trip, "places")
        return response.status_code, response.json()["detail"]

    # AI 설정이 없다
    assert blocked(ready_manual_trip(client, services, manual_ai_days())) == (
        422, "AI로 동선을 만들려면 입출국 시각과 페이스를 정해 주세요.",
    )
    # 장소를 하나도 모으지 않았다
    assert blocked(ready_manual_trip(client, services, [[], [], []], manual_ai_settings())) == (
        422, "모아 둔 장소가 없어요. 가고 싶은 관광지를 먼저 넣어 주세요.",
    )
    # 23:30 입국은 1일차가 이동만 하는 날인데 장소가 있다
    late_entry = ready_manual_trip(client, services, manual_ai_days(), manual_ai_settings(entry_time="23:30"))
    assert blocked(late_entry) == (
        422, "23:30에 입국하면 1일차는 공항에서 숙소로 이동만 해요. 1일차 장소 2곳을 다른 날로 옮겨 주세요.",
    )
    # 16:00 출국은 3일차가 14:00 마감이라 점심만인데 식당이 2곳이다(카페·바는 세지 않는다)
    days = manual_ai_days()
    days[2] += [
        place_item("g-2", "식당 2", kind="restaurant", restaurant_id="2"),
        place_item("g-3", "식당 3", kind="restaurant", restaurant_id="3"),
        place_item("pid-bar", "바", kind="bar"),
    ]
    lunch_only = ready_manual_trip(client, services, days, manual_ai_settings(departure_time="16:00"))
    assert blocked(lunch_only) == (
        422, "16:00에 출국하면 3일차는 점심만 먹어요. 3일차 식당 2곳 중 1곳을 빼 주세요. 카페·바는 세지 않아요.",
    )
    # 13:00 출국은 3일차가 11:00 마감이라 가장 이른 11:00에 점심을 시작해도 마감을 넘겨 끼니가 없다
    days = manual_ai_days()
    days[2].append(place_item("g-2", "식당 2", kind="restaurant", restaurant_id="2"))
    no_meal = ready_manual_trip(client, services, days, manual_ai_settings(departure_time="13:00"))
    assert blocked(no_meal) == (
        422,
        "13:00에 출국하면 3일차는 식사를 넣을 시간이 없어요. 3일차 식당 1곳을 다른 날로 옮겨 주세요. 카페·바는 세지 않아요.",
    )
    assert trips.runs == {}


def test_manual_trip_confirm_blocks_restaurants_that_cannot_fit(client, services, trips):
    def blocked(trip: dict) -> tuple[int, str]:
        response = confirm(client, trip, "places")
        return response.status_code, response.json()["detail"]

    # 1일차(금요일)에 고른 DB 식당 1이 그날 쉰다
    services.restaurants.closed_ids = frozenset({"1"})
    assert blocked(ready_manual_trip(client, services, manual_ai_days(), manual_ai_settings())) == (
        422, "그날 쉬는 식당이 있어요: 1일차 식당 1. 다른 날로 옮겨 주세요.",
    )

    # 모든 DB 식당이 17:00에 연다. 2일차는 식당 2·3이 둘 다 저녁에만 맞아 점심·저녁에 나눠 넣을 수 없고,
    # 16:00 출국인 3일차는 점심만인데 식당 1이 점심에 영업하지 않는다. 지도에서 고른 식당은 영업시간을 몰라 막지 않는다
    services.restaurants.closed_ids = frozenset()
    services.restaurants.open_time = "17:00:00"
    days = [
        [attraction("Dotonbori, Osaka"), place_item("pid-map-r", "지도에서 고른 식당", kind="restaurant")],
        [
            attraction("Kuromon Market, Osaka"),
            place_item("g-2", "식당 2", kind="restaurant", restaurant_id="2"),
            place_item("g-3", "식당 3", kind="restaurant", restaurant_id="3"),
        ],
        [attraction("Ebisubashi, Osaka"), place_item("g-1", "식당 1", kind="restaurant", restaurant_id="1")],
    ]
    assert blocked(ready_manual_trip(client, services, days, manual_ai_settings(departure_time="16:00"))) == (
        422,
        "둘 다 저녁에만 갈 수 있는 식당이 있어요: 2일차 식당 2·식당 3. 한 곳을 다른 날로 옮겨 주세요. "
        "그날 끼니 시간에 영업하지 않는 식당이 있어요: 3일차 식당 1. 다른 날로 옮겨 주세요.",
    )
    assert trips.runs == {}


def test_manual_trip_ai_route_check_lists_every_problem_without_saving(client, services):
    def check(trip: dict, ai_settings: dict | None) -> list[dict]:
        response = client.post(f"/api/v2/trips/{trip['trip']['id']}/ai-route-check", json={"ai_settings": ai_settings})
        assert response.status_code == 200, response.json()
        return response.json()

    # 숙소·공항을 정하지 않았고, 23:30 입국이라 1일차는 이동만 하는데 장소가 있으며, 16:00 출국인 3일차는 점심만인데 식당이 2곳이다.
    # 저장하지 않은 AI 설정으로 이유를 모두 함께 돌려준다
    days = manual_ai_days()
    days[2] += [
        place_item("g-2", "식당 2", kind="restaurant", restaurant_id="2"),
        place_item("g-3", "식당 3", kind="restaurant", restaurant_id="3"),
    ]
    trip = ready_manual_trip(client, services, days)
    places = trip["trip"]["places"]
    places["hotel"] = places["arrival_airport"] = None
    assert save_places(client, trip["trip"]["id"], trip["trip"]["revision"], places).status_code == 200
    trip = restore(client, trip["trip"]["id"])
    assert check(trip, manual_ai_settings(entry_time="23:30", departure_time="16:00")) == [
        {"kind": "missing_hotel", "message": "숙소를 아직 정하지 않았어요."},
        {"kind": "missing_arrival_airport", "message": "입국 공항을 아직 정하지 않았어요."},
        {
            "kind": "move_only_places",
            "message": "23:30에 입국하면 1일차는 공항에서 숙소로 이동만 해요. 1일차 장소 2곳을 다른 날로 옮겨 주세요.",
        },
        {
            "kind": "too_many_restaurants",
            "message": "16:00에 출국하면 3일차는 점심만 먹어요. 3일차 식당 2곳 중 1곳을 빼 주세요. 카페·바는 세지 않아요.",
        },
    ]
    # 시각을 고르기 전(AI 설정 null)에는 시각과 상관없는 이유만 돌려준다
    assert check(trip, None) == [
        {"kind": "missing_hotel", "message": "숙소를 아직 정하지 않았어요."},
        {"kind": "missing_arrival_airport", "message": "입국 공항을 아직 정하지 않았어요."},
    ]
    # 시각이 기간과 맞지 않으면 일차를 정할 수 없어 그 뒤 조건은 보지 않는다
    day_trip = client.post(
        "/api/v2/trips/manual", json=manual_draft(entry_date="2027-01-15", departure_date="2027-01-15"),
    ).json()
    assert check(day_trip, manual_ai_settings(entry_time="15:00", departure_time="16:00"))[-1] == {
        "kind": "invalid_times",
        "message": "입국 1시간 뒤부터 출국 2시간 전까지 활동할 수 있는 시간이 없어 일정을 만들 수 없습니다.",
    }
    # 날짜를 정하지 않았으면 날짜부터 정하게 한다
    assert check(create_manual_trip(client), manual_ai_settings())[0] == {
        "kind": "missing_dates", "message": "여행 날짜를 아직 정하지 않았어요.",
    }
    # 장소를 하나도 모으지 않았으면 시각을 고르기 전에도 막는다
    no_places = [{"kind": "no_places", "message": "모아 둔 장소가 없어요. 가고 싶은 관광지를 먼저 넣어 주세요."}]
    empty = ready_manual_trip(client, services, [[], [], []])
    assert check(empty, None) == check(empty, manual_ai_settings()) == no_places

    # 고칠 것이 없으면 빈 목록이고, 확인은 아무것도 저장하지 않는다
    ready = ready_manual_trip(client, services, manual_ai_days())
    assert check(ready, None) == check(ready, manual_ai_settings()) == []
    assert restore(client, ready["trip"]["id"])["trip"]["input"]["ai_settings"] is None
    # 식당만 모은 여행과 장소가 없는 날이 있는 여행은 막지 않는다
    restaurant_only = ready_manual_trip(client, services, [[place_item("g-1", "식당 1", kind="restaurant", restaurant_id="1")], [], []])
    assert check(restaurant_only, manual_ai_settings()) == []

    # AI 계획은 확인할 수 없다
    ai_trip = create_trip(client)
    rejected = client.post(f"/api/v2/trips/{ai_trip['trip']['id']}/ai-route-check", json={"ai_settings": manual_ai_settings()})
    assert (rejected.status_code, rejected.json()["detail"]) == (422, "AI 설정은 직접 만든 일정에서만 확인할 수 있습니다.")


def test_manual_trip_longer_than_ai_max_days_cannot_use_ai(client, services, trips):
    def check(trip: dict, ai_settings: dict | None) -> list[dict]:
        return client.post(f"/api/v2/trips/{trip['trip']['id']}/ai-route-check", json={"ai_settings": ai_settings}).json()

    too_many_days = {"kind": "too_many_days", "message": "AI 동선은 최대 5일까지인데 지금 일정은 6일이에요."}
    six_days = [*manual_ai_days(), [], [], []]

    # AI 최대 일수(5일)까지는 막지 않는다
    assert check(ready_manual_trip(client, services, six_days[:5]), manual_ai_settings()) == []

    # 6일 일정은 저장되지만, AI 창이 시각을 고르기 전부터 알리고 확정해도 AI 동선을 만들지 않는다
    trip = ready_manual_trip(client, services, six_days, manual_ai_settings())
    assert check(trip, None) == check(trip, manual_ai_settings()) == [too_many_days]
    response = confirm(client, trip, "places")
    assert (response.status_code, response.json()["detail"], trips.runs) == (422, too_many_days["message"], {})

    # 날짜를 정하기 전에도 일차 수로 미리 알린다
    undated = client.post("/api/v2/trips/manual", json=manual_draft(6)).json()
    assert check(undated, None)[:2] == [
        {"kind": "missing_dates", "message": "여행 날짜를 아직 정하지 않았어요."}, too_many_days,
    ]

    # 최대 일수를 8일로 두면 6일 일정도 AI 동선을 만든다
    client.app.state.ai_max_trip_days = 8
    assert check(trip, manual_ai_settings()) == []
    assert confirm(client, trip, "places").status_code == 202
    assert restore(client, trip["trip"]["id"])["trip"]["stage"] == "routes"


def test_manual_trip_runs_ai_routes_and_schedule(client, services):
    trip = ready_manual_trip(client, services, manual_ai_days(), manual_ai_settings())
    trip_id = trip["trip"]["id"]

    assert confirm(client, trip, "places").status_code == 202
    trip = restore(client, trip_id)
    assert (trip["trip"]["stage"], trip["status"]) == ("routes", "review")
    plans = {plan["daily_input"]["day"]: plan for plan in trip["trip"]["routes"]["assigned_daily_plans"]}

    # 방문할 곳은 관광지와 카페(식당 빼고)이고 모두 요청 장소로 다룬다. 하루 종료는 23:59, 출국일은 출국 2시간 전이다
    day2 = plans[2]["daily_input"]
    assert [stop["place_id"] for stop in day2["stops"]] == ["pid-kuromon", "pid-shinsaibashi", "pid-cafe"]
    assert (day2["user_chosen_stops"], day2["end_by"], plans[3]["daily_input"]["end_by"]) == (
        True, "2027-01-16T23:59:00", "2027-01-17T16:00:00",
    )
    # 비워 둔 관광지 활동은 동선을 만들 때 AI가 채워 장소 문서에도 함께 저장한다(식당·카페는 종류별 활동 그대로)
    assert [
        (place["place_id"], place["planned_activity"]) for day in trip["trip"]["places"]["days"] for place in day["places"]
    ] == [
        ("pid-dotonbori", "테스트 활동 1"), ("g-1", "식사"),
        ("pid-kuromon", "테스트 활동 2"), ("pid-shinsaibashi", "테스트 활동 3"),
        ("pid-cafe", "카페·디저트"), ("pid-map-r", "식사"),
        ("pid-ebisubashi", "테스트 활동 4"),
    ]
    assert [stop["planned_activity"] for stop in day2["stops"]] == ["테스트 활동 2", "테스트 활동 3", "카페·디저트"]
    # 식당은 고정 끼니로 넘기고, 동선에서는 식사 앞뒤 장소 중 식당에서 더 가까운 곳을 기준 장소로 둔다
    assert [
        meal["place"]["place_id"] for day in (1, 2) for meal in plans[day]["daily_input"]["fixed_meals"]
    ] == ["g-1", "pid-map-r"]
    assert [plans[day]["optimized_route"]["meal_plans"][0]["anchor_place_id"] for day in (1, 2)] == [
        "pid-dotonbori", "pid-kuromon",
    ]

    # 고정 끼니는 고른 식당 그대로(고른 식당 표시)이고, 빈 끼니는 고정 끼니에 쓴 식당을 피해 자동으로 채운다
    lunch1, dinner1 = plans[1]["selected_meals"]
    assert (lunch1["meal_type"], lunch1["fixed_place_id"], lunch1["restaurant_id"], lunch1["pinned"]) == (
        "lunch", "g-1", "1", True,
    )
    assert (dinner1["fixed_place_id"], dinner1["pinned"]) == (None, False)
    assert dinner1["restaurant_id"] in ("2", "3")
    lunch2 = plans[2]["selected_meals"][0]
    assert (lunch2["fixed_place_id"], lunch2["restaurant_id"], lunch2["selected"]["restaurant"]["opening_intervals"]) == (
        "pid-map-r", None, None,
    )

    # 동선 지시문: 고정 식당이 있는 날만 [고정 식사]를 붙인다(식당 좌표와 그날 영업시간)
    prompts = {
        day: next(prompt for prompt in services.llm.prompts["route_optimization"] if f"여행 날짜: 2027-01-1{4 + day}" in prompt)
        for day in (1, 2, 3)
    }
    assert "사용자 요청 장소: 아니오" not in prompts[2]
    assert "식당명: 식당 1\n좌표: 34.6687, 135.5013\n그날 영업시간: 11:00~22:00" in prompts[1]
    assert "식당명: 지도에서 고른 식당\n좌표: 34.6687, 135.5013\n그날 영업시간: 미확인" in prompts[2]
    assert "[고정 식사]" not in prompts[3]

    # 시간표까지 만든다
    assert confirm(client, trip, "routes").status_code == 202
    trip = restore(client, trip_id)
    assert trip["trip"]["stage"] == "schedule"
    assert [route["day"] for route in trip["trip"]["schedule"]["daily_routes"]] == [1, 2, 3]


def test_manual_trip_date_change_clears_ai_results(client, services):
    trip = ready_manual_trip(client, services, manual_ai_days(), manual_ai_settings())
    trip_id = trip["trip"]["id"]
    confirm(client, trip, "places")
    confirm(client, restore(client, trip_id), "routes")
    trip = restore(client, trip_id)
    places = trip["trip"]["places"]

    # 장소만 고치면 동선·시간표는 남고, 확정할 때 바뀐 날만 다시 만든다
    places["days"][2]["places"].append(place_item("pid-cafe-2", "3일차 카페", kind="cafe"))
    saved = save_places(client, trip_id, trip["trip"]["revision"], places)
    assert saved.status_code == 200
    assert (saved.json()["trip"]["routes"] is not None, saved.json()["changed_days"]) == (True, [3])

    # 날짜를 바꾸면 동선·시간표를 지운다. 모은 장소는 그대로다
    moved = save_places(
        client, trip_id, saved.json()["trip"]["revision"], places,
        trip_dates={"entry_date": "2027-01-22", "departure_date": "2027-01-24"},
    )
    assert moved.status_code == 200
    moved_trip = moved.json()["trip"]
    assert (moved_trip["routes"], moved_trip["schedule"], moved_trip["stage"]) == (None, None, "places")
    assert [len(day["places"]) for day in moved_trip["places"]["days"]] == [2, 4, 2]

    # 새 날짜로 AI 동선을 다시 만들 수 있다
    trip = restore(client, trip_id)
    checked = client.post(f"/api/v2/trips/{trip_id}/ai-route-check", json={"ai_settings": manual_ai_settings()})
    assert (checked.status_code, checked.json()) == (200, [])
    assert confirm(client, trip, "places").status_code == 202


def test_ai_trip_rejects_date_change(client):
    trip = create_trip(client)

    response = save_places(
        client, trip["trip"]["id"], 2, trip["trip"]["places"],
        trip_dates={"entry_date": "2027-01-15", "departure_date": "2027-01-18"},
    )

    assert (response.status_code, response.json()["detail"]) == (422, "AI로 만든 여행은 날짜와 일차 수를 바꿀 수 없습니다.")


# 동선 편집에서 지도로 직접 지정한 식당
CUSTOM_RESTAURANT = {
    "place_id": "pid-custom",
    "place_name": "직접 고른 식당",
    "latitude": 34.6700,
    "longitude": 135.5000,
    "address": "일본 오사카부 오사카시 직접 고른 식당",
}


def test_edit_routes_without_changes_keeps_routes(client, services):
    trip = scheduled_trip(client)
    routes = trip["trip"]["routes"]

    response = edit_routes(client, trip["trip"]["id"], 4, route_days(routes))

    assert response.status_code == 200
    edited = response.json()
    # 동선 단계로 돌아가지만 동선 결과가 그대로라 시간표를 다시 만들 날이 없다
    assert (edited["trip"]["stage"], edited["trip"]["revision"], edited["changed_days"]) == ("routes", 5, [])
    assert edited["trip"]["routes"] == routes
    # 식당을 바꾸지 않았으면 다시 읽을 음식점이 없다
    assert services.restaurants.restaurant_queries == [[]]


def test_edit_routes_merges_order_meals_and_restaurants(client, services):
    trip = scheduled_trip(client)
    routes = trip["trip"]["routes"]
    plan = routes["assigned_daily_plans"][1]
    stops = [stop["place_id"] for stop in plan["daily_input"]["stops"]]
    lunch = plan["selected_meals"][0]
    picked = next(restaurant_id for restaurant_id in ("1", "2", "3") if restaurant_id != lunch["restaurant_id"])
    # 2일차: 순서를 뒤집고 첫 관광지를 빼고, 점심은 새 첫 관광지 본 뒤 DB 식당, 저녁은 지도에서 고른 식당으로
    order = list(reversed(stops))[:-1]
    days = route_days(routes)
    days[1] = {
        "day": 2,
        "ordered_place_ids": order,
        "meals": [
            {
                "meal_type": "lunch", "anchor_place_id": order[0], "after_visit_count": 1,
                "restaurant": {"restaurant_id": picked},
            },
            {
                "meal_type": "dinner", "anchor_place_id": order[-1], "after_visit_count": len(order),
                "restaurant": {"place": CUSTOM_RESTAURANT},
            },
        ],
    }

    response = edit_routes(client, trip["trip"]["id"], 4, days)

    assert response.status_code == 200
    edited = response.json()
    # 고친 2일차만 시간표를 다시 만든다
    assert (edited["trip"]["stage"], edited["changed_days"]) == ("routes", [2])
    saved = edited["trip"]["routes"]["assigned_daily_plans"]
    assert (saved[0], saved[2]) == (routes["assigned_daily_plans"][0], routes["assigned_daily_plans"][2])
    route = saved[1]["optimized_route"]
    assert route["ordered_place_ids"] == order
    assert route["excluded_places"] == [{"place_id": stops[0], "reason": "직접 뺐어요"}]
    assert [(meal["anchor_place_id"], meal["after_visit_count"]) for meal in route["meal_plans"]] == [
        (order[0], 1), (order[-1], len(order)),
    ]
    new_lunch, new_dinner = saved[1]["selected_meals"]
    # 고른 DB 음식점은 다시 읽어 그날 영업 구간과 기준 장소와의 거리를 채우고 고정한다
    assert (new_lunch["restaurant_id"], new_lunch["pinned"]) == (picked, True)
    assert new_lunch["selected"]["restaurant"]["name"] == f"식당 {picked}"
    assert new_lunch["selected"]["restaurant"]["opening_intervals"] == [[660, 1320]]
    assert new_lunch["selected"]["distance_m"] > 0
    assert new_lunch["estimated_start_time"] == lunch["estimated_start_time"]
    # 지도에서 고른 식당은 DB ID와 영업시간이 없다
    assert (new_dinner["restaurant_id"], new_dinner["pinned"]) == (None, True)
    assert new_dinner["selected"]["restaurant"]["google_place_id"] == "pid-custom"
    assert new_dinner["selected"]["restaurant"]["opening_intervals"] is None
    # 바꾼 DB 음식점만 다시 읽는다
    assert services.restaurants.restaurant_queries == [[picked]]


def drop_last_day(days: list[dict]) -> None:
    days.pop()


def add_unknown_place(days: list[dict]) -> None:
    days[1]["ordered_place_ids"].append("pid-unknown")


def repeat_place(days: list[dict]) -> None:
    days[1]["ordered_place_ids"].append(days[1]["ordered_place_ids"][0])


def drop_dinner(days: list[dict]) -> None:
    days[1]["meals"].pop()


def anchor_outside_route(days: list[dict]) -> None:
    days[1]["meals"][0]["anchor_place_id"] = "pid-unknown"


def anchor_away_from_meal(days: list[dict]) -> None:
    # 첫 관광지를 본 뒤 점심인데 세 번째 관광지 근처에서 식당을 찾는다
    days[1]["meals"][0]["anchor_place_id"] = days[1]["ordered_place_ids"][2]


def meal_beyond_route(days: list[dict]) -> None:
    days[1]["meals"][1]["after_visit_count"] = 99


def lunch_after_dinner(days: list[dict]) -> None:
    # 점심은 마지막 관광지 뒤, 저녁은 첫 관광지 앞으로 옮긴다(기준 장소는 이웃한 그 관광지)
    order = days[1]["ordered_place_ids"]
    days[1]["meals"][0].update(after_visit_count=len(order), anchor_place_id=order[-1])
    days[1]["meals"][1].update(after_visit_count=0, anchor_place_id=order[0])


def unknown_restaurant(days: list[dict]) -> None:
    days[1]["meals"][0]["restaurant"] = {"restaurant_id": "999"}


def restaurant_with_both_sources(days: list[dict]) -> None:
    days[1]["meals"][0]["restaurant"] = {"restaurant_id": "1", "place": CUSTOM_RESTAURANT}


def restaurant_with_text_id(days: list[dict]) -> None:
    days[1]["meals"][0]["restaurant"] = {"restaurant_id": "abc"}


def restaurant_with_long_name(days: list[dict]) -> None:
    days[1]["meals"][0]["restaurant"] = {"place": {**CUSTOM_RESTAURANT, "place_name": "가" * 201}}


@pytest.mark.parametrize(
    ("change", "detail"),
    [
        (drop_last_day, "동선 계획이 있는 날을 모두 일차순으로 보내야 합니다."),
        (add_unknown_place, "2일차: 방문 순서에는 그날 관광지를 중복 없이 넣어야 합니다."),
        (repeat_place, "2일차: 방문 순서에는 그날 관광지를 중복 없이 넣어야 합니다."),
        (drop_dinner, "2일차: 식사는 저장된 동선과 같은 종류로 보내야 합니다."),
        (anchor_outside_route, "2일차 점심: 기준 장소는 식사 위치의 바로 앞 장소나 바로 뒤 장소여야 합니다."),
        (anchor_away_from_meal, "2일차 점심: 기준 장소는 식사 위치의 바로 앞 장소나 바로 뒤 장소여야 합니다."),
        (meal_beyond_route, "2일차 저녁: 식사 위치(99)가 방문 목록 범위(0~3)를 벗어났습니다."),
        (lunch_after_dinner, "2일차 저녁: 식사 위치가 앞 식사보다 앞입니다. 점심이 저녁보다 앞이어야 합니다."),
        (unknown_restaurant, "없는 음식점입니다: 999"),
        # 요청 형식 검증(FastAPI)
        (restaurant_with_both_sources, None),
        (restaurant_with_text_id, None),
        (restaurant_with_long_name, None),
    ],
)
def test_edit_routes_rejects_invalid_edit(client, change, detail):
    trip = scheduled_trip(client)
    days = route_days(trip["trip"]["routes"])
    change(days)

    response = edit_routes(client, trip["trip"]["id"], 4, days)

    assert response.status_code == 422
    if detail is not None:
        assert response.json()["detail"] == detail
    # 거절한 편집은 문서를 바꾸지 않는다
    assert restore(client, trip["trip"]["id"])["trip"]["revision"] == 4


def pin_second_day_lunch(client, trip: dict, place: dict) -> dict:
    # 2일차 점심을 지도에서 고른 식당으로 바꿔 저장한다(고정)
    days = route_days(trip["trip"]["routes"])
    days[1]["meals"][0]["restaurant"] = {"place": place}
    response = edit_routes(client, trip["trip"]["id"], trip["trip"]["revision"], days)
    assert response.status_code == 200
    return response.json()


def test_recalculating_day_keeps_pinned_restaurant(client):
    trip = pin_second_day_lunch(client, scheduled_trip(client), CUSTOM_RESTAURANT)

    # 2일차 동선을 다시 만든다(그날 다시 최적화와 같은 확정)
    assert confirm(client, trip, "places", days=[2]).status_code == 202
    lunch = restore(client, trip["trip"]["id"])["trip"]["routes"]["assigned_daily_plans"][1]["selected_meals"][0]

    assert (lunch["selected"]["restaurant"]["google_place_id"], lunch["pinned"], lunch["released_pin_note"]) == (
        "pid-custom", True, None,
    )


def test_recalculating_day_releases_far_pinned_restaurant_and_keeps_note_on_edit(client):
    # 기준 장소에서 약 5.5km 떨어진 식당을 고른다
    far = {**CUSTOM_RESTAURANT, "latitude": CUSTOM_RESTAURANT["latitude"] + 0.05}
    trip = pin_second_day_lunch(client, scheduled_trip(client), far)

    confirm(client, trip, "places", days=[2])
    trip = restore(client, trip["trip"]["id"])
    lunch = trip["trip"]["routes"]["assigned_daily_plans"][1]["selected_meals"][0]

    # 새로 배정하고 유지하지 못한 이유를 남긴다
    assert lunch["restaurant_id"] in ("1", "2", "3")
    assert lunch["pinned"] is False
    assert lunch["released_pin_note"] == "고른 식당(직접 고른 식당)을 유지하지 못했어요: 새 기준 장소에서 3,000m 안에 없어요"
    # 고치지 않고 저장하면 안내를 포함해 동선 결과가 그대로다
    edited = edit_routes(client, trip["trip"]["id"], trip["trip"]["revision"], route_days(trip["trip"]["routes"]))
    assert edited.json()["trip"]["routes"] == trip["trip"]["routes"]


def place_item(place_id: str, name: str, **fields) -> dict:
    # 장소 문서의 관광지(종류를 주지 않으면 관광지)
    return {
        "place_id": place_id, "place_name": name, "latitude": 34.6687, "longitude": 135.5013,
        "address": f"주소 {name}", "city": None, "planned_activity": "", "request_id": None, **fields,
    }


def test_manual_trip_saves_restaurants_in_user_order(client):
    trip = create_manual_trip(client)
    days = [{
        "day": 1,
        "places": [
            place_item("pid-a", "관광지 A"),
            place_item("pid-r1", "DB 식당", kind="restaurant", restaurant_id="1"),
            place_item("pid-b", "관광지 B"),
            place_item("pid-r2", "지도에서 고른 식당", kind="restaurant"),
        ],
    }]

    response = save_places(client, trip["trip"]["id"], 1, {**trip["trip"]["places"], "days": days})

    assert response.status_code == 200
    saved = response.json()["trip"]["places"]["days"][0]["places"]
    # 사용자가 정한 순서 그대로이고, 식당의 빈 활동은 "식사", 관광지는 빈 칸 그대로다
    assert [(place["place_id"], place["kind"], place["restaurant_id"], place["planned_activity"]) for place in saved] == [
        ("pid-a", "attraction", None, ""),
        ("pid-r1", "restaurant", "1", "식사"),
        ("pid-b", "attraction", None, ""),
        ("pid-r2", "restaurant", None, "식사"),
    ]


def test_manual_trip_saves_custom_order_flag(client):
    trip = create_manual_trip(client)
    trip_id, places = trip["trip"]["id"], trip["trip"]["places"]
    places["days"] = [{
        "day": 1,
        "places": [place_item("pid-a", "관광지 A"), place_item("pid-b", "관광지 B")],
        "custom_order": True,
    }]

    saved = save_places(client, trip_id, 1, places)

    # 동선 페이지에서 순서를 바꾼 날 표시를 그대로 저장한다
    assert saved.status_code == 200
    assert saved.json()["trip"]["places"]["days"][0]["custom_order"] is True

    # 표시가 없는 일차(표시가 생기기 전에 저장한 문서)는 순서를 바꾸지 않은 날이다
    places["days"] = [{"day": 1, "places": [place_item("pid-a", "관광지 A")]}]
    resaved = save_places(client, trip_id, 2, places)
    assert resaved.json()["trip"]["places"]["days"][0]["custom_order"] is False


def test_manual_trip_saves_cafe_and_bar(client):
    trip = create_manual_trip(client)
    days = [{
        "day": 1,
        "places": [
            place_item("pid-a", "관광지 A"),
            place_item("pid-c", "DB 카페", kind="cafe", restaurant_id="24", category="카페"),
            place_item("pid-b", "검색으로 고른 바", kind="bar"),
        ],
    }]

    response = save_places(client, trip["trip"]["id"], 1, {**trip["trip"]["places"], "days": days})

    assert response.status_code == 200
    saved = response.json()["trip"]["places"]["days"][0]["places"]
    # 카페·바도 활동을 받지 않고, 비우면 종류별 활동으로 저장한다
    assert [(place["kind"], place["category"], place["planned_activity"]) for place in saved] == [
        ("attraction", None, ""),
        ("cafe", "카페", "카페·디저트"),
        ("bar", None, "술 한잔"),
    ]


@pytest.mark.parametrize("kind", ["restaurant", "cafe", "bar"])
def test_ai_trip_saves_food_places(client, kind):
    # AI 계획도 장소 페이지에서 식당·카페·바를 넣는다(식당은 동선을 만들 때 그날 끼니로 고정한다)
    trip = create_trip(client)
    places = trip["trip"]["places"]
    places["days"][0]["places"].append(place_item("pid-r1", "먹고 마시는 곳", kind=kind, restaurant_id="1"))

    response = save_places(client, trip["trip"]["id"], 2, places)

    assert response.status_code == 200, response.json()
    saved = response.json()["trip"]["places"]["days"][0]["places"][-1]
    assert (saved["place_id"], saved["kind"]) == ("pid-r1", kind)


def test_ai_trip_confirm_blocks_restaurants_that_cannot_fit(client, trips):
    # AI 계획도 장소를 확정할 때 고른 식당을 그날 끼니에 넣을 수 있는지 직접 일정과 같은 규칙·문구로 확인한다.
    # 2일차는 점심·저녁만인데 식당이 3곳이라 동선을 만들지 않는다
    trip = create_trip(client)
    places = trip["trip"]["places"]
    places["days"][1]["places"] += [
        place_item(f"g-{number}", f"식당 {number}", kind="restaurant", restaurant_id=str(number)) for number in (1, 2, 3)
    ]
    saved = save_places(client, trip["trip"]["id"], 2, places)
    assert saved.status_code == 200, saved.json()

    response = confirm(client, saved.json(), "places")

    assert (response.status_code, response.json()["detail"]) == (
        422, "2일차는 점심·저녁만 먹어요. 2일차 식당 3곳 중 1곳을 빼 주세요. 카페·바는 세지 않아요.",
    )
    assert len(trips.runs) == 1


def test_ai_trip_runs_routes_with_chosen_restaurant(client, services):
    # AI 계획 장소에 넣은 식당은 그날 끼니로 고정하고(고른 식당 표시), 카페는 요청하지 않은 방문할 곳으로 넘긴다
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]
    places = trip["trip"]["places"]
    places["days"][0]["places"] += [
        place_item("g-1", "식당 1", kind="restaurant", restaurant_id="1", category="라멘"),
        place_item("pid-cafe", "카페", kind="cafe"),
    ]
    saved = save_places(client, trip_id, 2, places)
    assert saved.status_code == 200, saved.json()

    assert confirm(client, saved.json(), "places").status_code == 202
    trip = restore(client, trip_id)
    assert (trip["trip"]["stage"], trip["status"]) == ("routes", "review")
    plan = next(plan for plan in trip["trip"]["routes"]["assigned_daily_plans"] if plan["daily_input"]["day"] == 1)

    daily_input = plan["daily_input"]
    assert [meal["place"]["place_id"] for meal in daily_input["fixed_meals"]] == ["g-1"]
    assert (daily_input["user_chosen_stops"], daily_input["stops"][-1]["place_id"]) == (False, "pid-cafe")
    fixed = next(meal for meal in plan["selected_meals"] if meal["fixed_place_id"] == "g-1")
    assert (fixed["restaurant_id"], fixed["pinned"]) == ("1", True)


def saved_ids(response) -> list[str]:
    return [restaurant["restaurant_id"] for restaurant in response.json()["restaurants"]]


def test_saved_restaurants_are_kept_per_trip_apart_from_the_document(client, trips):
    # 찜은 여행 문서와 따로 찜한 순서대로 남고, 같은 식당을 다시 찜하거나 찜하지 않은 식당을 해제해도 그대로다
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]
    url = f"/api/v2/trips/{trip_id}/saved-restaurants"
    assert saved_ids(client.get(url)) == []
    assert saved_ids(client.put(f"{url}/2")) == ["2"]
    assert saved_ids(client.put(f"{url}/1")) == ["2", "1"]
    assert saved_ids(client.put(f"{url}/2")) == ["2", "1"]
    assert saved_ids(client.delete(f"{url}/2")) == ["1"]
    assert saved_ids(client.delete(f"{url}/3")) == ["1"]
    # 목록은 찜한 식당 칸 카드와 일차에 넣을 장소에 쓰는 정보와 사진을 함께 준다
    assert client.get(url).json() == {
        "restaurants": [
            {
                "restaurant_id": "1", "google_place_id": "g-1", "name": "식당 1", "address": "주소 1",
                "scope": "식당", "category": "라멘", "latitude": BASE_LAT + 0.001, "longitude": BASE_LNG,
                "photo": {
                    "small_url": "https://photos.test/g-1/small.jpg", "large_url": "https://photos.test/g-1/large.jpg",
                    "author_name": "작성자 1", "author_uri": "https://maps.google.com/contrib/1",
                    "google_maps_uri": "https://maps.google.com/photos/1",
                },
            }
        ]
    }
    # 여행 문서는 바꾸지 않는다(revision 그대로)
    assert restore(client, trip_id)["trip"]["revision"] == trip["trip"]["revision"]

    # AI가 만드는 중에도 찜할 수 있다
    run_id = UUID(trip["run"]["id"])
    trips.runs[run_id] = trips.runs[run_id].model_copy(update={"status": "running"})
    assert saved_ids(client.put(f"{url}/3")) == ["1", "3"]

    # 다른 여행의 찜은 따로다
    other = create_trip(client)
    assert saved_ids(client.get(f"/api/v2/trips/{other['trip']['id']}/saved-restaurants")) == []


def test_saved_restaurants_skip_restaurants_no_longer_browsable(client, trips):
    # 찜한 뒤 식당 둘러보기에 나오지 않게 된 식당(영업 종료 등)은 목록에서 빠진다
    trip_id = create_trip(client)["trip"]["id"]
    url = f"/api/v2/trips/{trip_id}/saved-restaurants"
    client.put(f"{url}/1")
    trips.saved_restaurants[UUID(trip_id)].append("99")
    assert saved_ids(client.get(url)) == ["1"]


def test_saved_restaurants_reject_unknown_trip_and_restaurant(client):
    trip = create_trip(client)
    missing_restaurant = client.put(f"/api/v2/trips/{trip['trip']['id']}/saved-restaurants/99")
    assert (missing_restaurant.status_code, missing_restaurant.json()["detail"]) == (404, "식당을 찾을 수 없습니다.")

    unknown_trip = uuid4()
    for response in (
        client.get(f"/api/v2/trips/{unknown_trip}/saved-restaurants"),
        client.put(f"/api/v2/trips/{unknown_trip}/saved-restaurants/1"),
        client.delete(f"/api/v2/trips/{unknown_trip}/saved-restaurants/1"),
    ):
        assert (response.status_code, response.json()["detail"]) == (404, "여행을 찾을 수 없습니다.")


def test_trip_apis_need_login_but_trip_days_and_restaurants_do_not(client):
    trip = create_trip(client)
    trip_id, run_id = trip["trip"]["id"], trip["run"]["id"]
    del client.app.dependency_overrides[current_user]

    revision = {"revision": trip["trip"]["revision"]}
    for method, url, body in (
        ("post", "/api/v2/trips", trip_payload()),
        ("post", "/api/v2/trips/manual", manual_draft()),
        ("get", "/api/v2/ai-credits", None),
        ("get", "/api/v2/trips?limit=6", None),
        ("get", f"/api/v2/trips/{trip_id}", None),
        ("delete", f"/api/v2/trips/{trip_id}", None),
        ("get", f"/api/v2/trips/{trip_id}/photos", None),
        ("post", f"/api/v2/trips/{trip_id}/ai-route-check", {"ai_settings": None}),
        ("patch", f"/api/v2/trips/{trip_id}", {**revision, "stage": "places", "result": trip["trip"]["places"]}),
        ("post", f"/api/v2/trips/{trip_id}/stages/places/confirm", revision),
        ("get", f"/api/v2/trips/{trip_id}/runs/{run_id}", None),
        ("post", f"/api/v2/trips/{trip_id}/runs/{run_id}/retry", revision),
        ("get", f"/api/v2/trips/{trip_id}/saved-restaurants", None),
        ("put", f"/api/v2/trips/{trip_id}/saved-restaurants/1", None),
        ("delete", f"/api/v2/trips/{trip_id}/saved-restaurants/1", None),
    ):
        response = client.request(method, url, json=body)
        assert (response.status_code, response.json()["detail"]) == (401, LOGIN_REQUIRED_ERROR), url

    # 여행과 상관없는 API는 로그인하지 않아도 쓴다
    period = {"entry_date": "2027-01-15", "entry_time": "10:00", "departure_date": "2027-01-17", "departure_time": "22:00"}
    assert client.post("/api/v2/trip-days", json=period).status_code == 200
    assert client.get("/api/v2/airports").status_code == 200
    assert client.get("/api/v2/restaurant-regions").status_code == 200


def test_other_accounts_trip_is_not_found(client):
    trip = create_trip(client)
    trip_id, run_id = trip["trip"]["id"], trip["run"]["id"]
    login_as(client.app, OTHER)

    # 남의 여행은 없는 여행과 똑같이 답한다
    revision = {"revision": trip["trip"]["revision"]}
    for method, url, body in (
        ("get", f"/api/v2/trips/{trip_id}", None),
        ("delete", f"/api/v2/trips/{trip_id}", None),
        ("get", f"/api/v2/trips/{trip_id}/photos", None),
        ("post", f"/api/v2/trips/{trip_id}/ai-route-check", {"ai_settings": None}),
        ("patch", f"/api/v2/trips/{trip_id}", {**revision, "stage": "places", "result": trip["trip"]["places"]}),
        ("post", f"/api/v2/trips/{trip_id}/stages/places/confirm", revision),
        ("get", f"/api/v2/trips/{trip_id}/runs/{run_id}", None),
        ("post", f"/api/v2/trips/{trip_id}/runs/{run_id}/retry", revision),
        ("get", f"/api/v2/trips/{trip_id}/saved-restaurants", None),
        ("put", f"/api/v2/trips/{trip_id}/saved-restaurants/1", None),
        ("delete", f"/api/v2/trips/{trip_id}/saved-restaurants/1", None),
    ):
        response = client.request(method, url, json=body)
        assert (response.status_code, response.json()["detail"]) == (404, "여행을 찾을 수 없습니다."), url
    assert client.get("/api/v2/trips", params={"limit": 6}).json() == {"trips": [], "total": 0}

    # 주인에게는 그대로 남아 있다
    login_as(client.app, OWNER)
    assert restore(client, trip_id)["trip"]["revision"] == trip["trip"]["revision"]


def test_my_trips_are_newest_first_in_pages(client, trips):
    first = create_manual_trip(client)["trip"]["id"]
    planned = create_trip(client)["trip"]["id"]
    third = create_manual_trip(client)["trip"]["id"]
    login_as(client.app, OTHER)
    create_manual_trip(client)
    login_as(client.app, OWNER)
    # 최근에 고친 순: 첫 직접 일정, 셋째 직접 일정, AI 계획
    base = datetime(2027, 1, 1, tzinfo=timezone.utc)
    for trip_id, hours in ((first, 3), (planned, 1), (third, 2)):
        trips.trips[UUID(trip_id)] = trips.trips[UUID(trip_id)].model_copy(update={"updated_at": base + timedelta(hours=hours)})

    page = client.get("/api/v2/trips", params={"limit": 2}).json()
    assert ([item["trip"]["id"] for item in page["trips"]], page["total"]) == ([first, third], 3)
    rest = client.get("/api/v2/trips", params={"limit": 2, "offset": 2}).json()
    assert [item["trip"]["id"] for item in rest["trips"]] == [planned]
    # 카드에 쓰도록 가장 최근 실행과 화면 상태를 함께 준다. 직접 일정은 실행이 없다
    assert (rest["trips"][0]["run"]["stage"], rest["trips"][0]["status"]) == ("places", "review")
    assert (page["trips"][0]["run"], page["trips"][0]["status"]) == (None, "review")
    # 한 번에 받는 수는 1~6개다
    assert client.get("/api/v2/trips", params={"limit": 7}).status_code == 422
    assert client.get("/api/v2/trips", params={"limit": 0}).status_code == 422


def test_delete_trip_removes_its_runs_and_saved_restaurants(client, trips):
    trip_id = create_trip(client)["trip"]["id"]
    client.put(f"/api/v2/trips/{trip_id}/saved-restaurants/1")

    response = client.delete(f"/api/v2/trips/{trip_id}")
    assert (response.status_code, response.content) == (204, b"")
    assert client.get(f"/api/v2/trips/{trip_id}").status_code == 404
    assert client.get("/api/v2/trips", params={"limit": 6}).json() == {"trips": [], "total": 0}
    assert all(run.trip_id != UUID(trip_id) for run in trips.runs.values())
    assert UUID(trip_id) not in trips.saved_restaurants


def test_delete_trip_waits_for_running_ai(client, trips):
    trip = create_trip(client)
    trip_id = UUID(trip["trip"]["id"])
    # AI가 만드는 중인 여행은 지우지 않는다
    trips.create_run(trip_id, "routes", None, trip["trip"]["revision"], None)

    response = client.delete(f"/api/v2/trips/{trip_id}")
    assert (response.status_code, response.json()["detail"]) == (409, ACTIVE_RUN_ERROR)
    assert client.get(f"/api/v2/trips/{trip_id}").status_code == 200


def credits(client) -> dict:
    # 로그인한 계정의 AI 사용권(제한 없음 여부, 남은 횟수)과 AI 최대 일수
    return client.get("/api/v2/ai-credits").json()


def on_day(monkeypatch, day: dict) -> None:
    # 사용권을 채우고 무료 횟수를 다시 세는 기준 날짜(한국 시간)를 day["today"]로 바꿔 둔다
    for module in ("trips", "ai_credits", "runner"):
        monkeypatch.setattr(f"backend.api.{module}.korea_today", lambda: day["today"])


def test_ai_credits_start_with_signup_and_each_run_uses_one(client):
    # 아직 쓴 적이 없으면 가입 횟수 6회다
    assert credits(client) == {"unlimited": False, "balance": 6, "free_left": 3, "max_trip_days": 5}

    # AI 일정 만들기(장소 계획)에 1회, 동선 만들기에 1회를 쓴다
    trip = create_trip(client)
    assert (trip["run"]["charged"], credits(client)["balance"]) == (True, 5)
    assert confirm(client, trip, "places").status_code == 202
    assert credits(client)["balance"] == 4


def test_ai_credits_run_out(client, trips, monkeypatch):
    day = {"today": date(2027, 1, 15)}
    on_day(monkeypatch, day)
    trip = create_trip(client)
    trips.credits.rows[OWNER.id] = (0, day["today"])
    trip_count, run_count = len(trips.trips), len(trips.runs)

    # 남은 횟수가 없으면 여행도 실행도 만들지 않는다
    for response in (client.post("/api/v2/trips", json=trip_payload()), confirm(client, trip, "places")):
        assert (response.status_code, response.json()["detail"]) == (429, NO_AI_CREDITS_ERROR)
    assert (len(trips.trips), len(trips.runs)) == (trip_count, run_count)


def test_ai_credits_refill_up_to_three_on_next_day(client, trips, monkeypatch):
    day = {"today": date(2027, 1, 15)}
    on_day(monkeypatch, day)

    # 날짜가 바뀌면 3회보다 적을 때만 3회로 채우고, 더 많이 남아 있으면 그대로다
    for left, next_day in ((0, 3), (1, 3), (4, 4)):
        trips.credits.rows[OWNER.id] = (left, date(2027, 1, 15))
        day["today"] = date(2027, 1, 15)
        assert credits(client)["balance"] == left
        day["today"] = date(2027, 1, 16)
        assert credits(client)["balance"] == next_day

    # 채운 날에 쓰면 채운 횟수에서 줄어든다
    trips.credits.rows[OWNER.id] = (0, date(2027, 1, 15))
    create_trip(client)
    assert credits(client)["balance"] == 2


def test_failed_run_gives_credit_back_and_retry_uses_it_again(client, services):
    # 실패로 끝난 실행에 쓴 사용권은 돌려준다
    services.llm.responses["city_planning"] = fail
    failed = create_trip(client)
    assert (failed["status"], credits(client)["balance"]) == ("failed", 6)

    # 다시 시도는 다시 1회를 쓴다
    services.llm.responses["city_planning"] = city_planning_response
    trip_id, run_id = failed["trip"]["id"], failed["run"]["id"]
    response = client.post(f"/api/v2/trips/{trip_id}/runs/{run_id}/retry", json={"revision": 1})
    assert (response.status_code, credits(client)["balance"]) == (202, 5)


def test_rerunning_only_failed_days_does_not_use_credit(client, services):
    # 장소 계획과 2일차만 실패한 동선 만들기에 2회를 썼다(일부 날만 실패한 실행도 1회다)
    trip = route_failed_trip(client, services)
    assert credits(client)["balance"] == 4

    # 실패한 날만 다시 만드는 실행은 세지 않는다
    assert confirm(client, trip, "places", days=[2]).status_code == 202
    assert credits(client)["balance"] == 4

    # 잘 만든 날을 다시 최적화하면 1회를 쓴다
    trip = restore(client, trip["trip"]["id"])
    assert confirm(client, trip, "places", days=[1]).status_code == 202
    assert credits(client)["balance"] == 3


def left(client) -> tuple[int, int]:
    # 오늘 남은 사용권과 무료 횟수
    status = credits(client)
    return status["balance"], status["free_left"]


def test_failed_runs_give_credit_back_three_times_a_day(client, services, monkeypatch):
    day = {"today": date(2027, 1, 15)}
    on_day(monkeypatch, day)
    services.llm.responses["city_planning"] = fail

    # 세 번까지는 실패해도 사용권이 줄지 않고, 실행도 사용권을 쓰지 않은 것으로 바뀐다
    for free_left in (2, 1, 0):
        failed = create_trip(client)
        assert (failed["status"], failed["run"]["charged"], left(client)) == ("failed", False, (6, free_left))

    # 네 번째부터는 돌려주지 않는다
    failed = create_trip(client)
    assert (failed["status"], failed["run"]["charged"], left(client)) == ("failed", True, (5, 0))

    # 다음 날에는 다시 세 번까지 돌려준다
    day["today"] = date(2027, 1, 16)
    assert left(client) == (5, 3)
    assert (create_trip(client)["run"]["charged"], left(client)) == (False, (5, 2))


def test_rerunning_only_failed_days_is_free_three_times_a_day(client, services, trips):
    # 2일차 동선이 계속 실패하는 여행. 장소 계획과 동선 만들기에 2회를 썼다
    trip = route_failed_trip(client, services)
    services.llm.responses["route_optimization"] = fail_second_day_route
    trip_id = trip["trip"]["id"]
    assert left(client) == (4, 3)

    for free_left in (2, 1, 0):
        run = confirm(client, restore(client, trip_id), "places", days=[2]).json()["run"]
        assert (run["charged"], left(client)) == (False, (4, free_left))

    # 무료 횟수를 다 쓰면 실패한 날만 다시 만들 때도 1회를 쓴다. 남은 횟수가 없으면 만들지 않는다
    run = confirm(client, restore(client, trip_id), "places", days=[2]).json()["run"]
    assert (run["charged"], left(client)) == (True, (3, 0))
    trips.credits.rows[OWNER.id] = (0, korea_today())
    response = confirm(client, restore(client, trip_id), "places", days=[2])
    assert (response.status_code, response.json()["detail"]) == (429, NO_AI_CREDITS_ERROR)


def test_free_runs_count_failed_runs_and_failed_days_together(client, services):
    trip = route_failed_trip(client, services)
    trip_id, places = trip["trip"]["id"], trip["trip"]["places"]

    # 2일차만 다시 만들던 실행이 통째로 실패한 경우(비운 활동을 AI가 채우지 못함): 무료 1번을 썼고, 돌려줄 사용권은 없다
    for place in places["days"][1]["places"]:
        place["planned_activity"] = ""
    services.llm.responses["activity_filling"] = fail
    edited = edit(client, trip_id, 3, "places", places).json()
    assert confirm(client, edited, "places").status_code == 202
    failed = restore(client, trip_id)
    assert (failed["status"], failed["run"]["days"], failed["run"]["charged"], left(client)) == ("failed", [2], False, (4, 2))

    # 다시 시도도 실패한 날만 만드는 실행이라 무료 1번을 쓴다
    retry = client.post(f"/api/v2/trips/{trip_id}/runs/{failed['run']['id']}/retry", json={"revision": 4})
    assert (retry.status_code, retry.json()["run"]["charged"], left(client)) == (202, False, (4, 1))

    # 다른 여행의 실행이 실패해 돌려받으면 함께 세어 무료 횟수를 다 쓴다
    services.llm.responses["city_planning"] = fail
    assert (create_trip(client)["run"]["charged"], left(client)) == (False, (4, 0))
    assert (create_trip(client)["run"]["charged"], left(client)) == (True, (3, 0))


def route_recovered_trip(client, services) -> dict:
    # 2일차 동선이 실패한 채 시간표까지 만든 뒤 2일차 동선을 무료로 다시 만든 여행(revision 5, 사용권 3회·무료 2번 남음)
    trip = route_failed_trip(client, services)
    trip_id = trip["trip"]["id"]
    confirm(client, trip, "routes")
    confirm(client, restore(client, trip_id), "places", days=[2])
    trip = restore(client, trip_id)
    assert (trip["trip"]["revision"], left(client)) == (5, (3, 2))
    return trip


def test_schedule_missed_by_failed_route_is_not_counted(client, services, trips):
    trip = route_recovered_trip(client, services)
    trip_id = trip["trip"]["id"]

    # 사용권이 없어도 2일차 시간표를 만들고, 무료 횟수도 줄지 않는다
    trips.credits.rows[OWNER.id] = (0, korea_today())
    response = confirm(client, trip, "routes")
    run = response.json()["run"]
    assert (response.status_code, run["days"], run["charged"], left(client)) == (202, [2], False, (0, 2))
    trip = restore(client, trip_id)
    assert [route["day"] for route in trip["trip"]["schedule"]["daily_routes"]] == [1, 2, 3]

    # 이제 시간표가 있는 날이라 다시 만들면 사용권을 쓴다
    assert confirm(client, trip, "routes", days=[2]).status_code == 429
    trips.credits.rows[OWNER.id] = (3, korea_today())
    run = confirm(client, trip, "routes", days=[2]).json()["run"]
    assert (run["charged"], left(client)) == (True, (2, 2))


def test_schedule_missed_by_failed_route_with_scheduled_day_uses_credit(client, services):
    trip = route_recovered_trip(client, services)

    # 시간표가 있는 1일차도 함께 만들면 사용권 1회를 쓴다
    run = confirm(client, trip, "routes", days=[1]).json()["run"]
    assert (run["days"], run["charged"], left(client)) == ([1, 2], True, (2, 2))


def test_schedule_missed_by_failed_route_with_failed_day_uses_free_run(client, services, monkeypatch):
    # 2일차는 동선이, 3일차는 시간표가 실패한 여행
    lookup = services.transit.lookup

    def failing_lookup(origin, destination, departure_at):
        if departure_at.date() == date(2027, 1, 17):
            raise RuntimeError("교통 조회 오류")
        return lookup(origin, destination, departure_at)

    with monkeypatch.context() as broken:
        broken.setattr(services.transit, "lookup", failing_lookup)
        trip = route_recovered_trip(client, services)
    assert [failure["day"] for failure in trip["trip"]["schedule"]["failed_schedule_days"]] == [3]

    # 둘 다 실패 때문에 만드는 날이라 무료 1번을 쓴다
    run = confirm(client, trip, "routes").json()["run"]
    assert (run["days"], run["charged"], left(client)) == ([2, 3], False, (3, 1))


def test_uncounted_schedule_stays_uncounted_after_server_error(client, services, trips, monkeypatch):
    trip = route_recovered_trip(client, services)
    trip_id = trip["trip"]["id"]

    # 세지 않은 시간표 실행이 DB 오류로 끊기면 돌려줄 것이 없다
    def raise_db_error(*args):
        raise RuntimeError("DB 연결 끊김")

    with monkeypatch.context() as broken:
        broken.setattr(trips, "save_run_result", raise_db_error)
        run_id = confirm(client, trip, "routes").json()["run"]["id"]
    polled = client.get(f"/api/v2/trips/{trip_id}/runs/{run_id}").json()
    assert (polled["status"], polled["charged"], left(client)) == ("failed", False, (3, 2))

    # 다시 시도도 세지 않는다
    retry = client.post(f"/api/v2/trips/{trip_id}/runs/{run_id}/retry", json={"revision": 5})
    assert (retry.status_code, retry.json()["run"]["charged"], left(client)) == (202, False, (3, 2))


def test_server_errors_give_credit_back_without_free_run(client, trips, monkeypatch):
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]
    # 오늘 무료 횟수를 다 쓴 계정
    trips.credits.free_used[OWNER.id] = 3
    before = left(client)

    # 동선 실행이 결과를 저장하다 DB 오류로 끝나 실행 중으로 남았다가, 다음 조회에서 실패로 바뀐다
    def raise_db_error(*args):
        raise RuntimeError("DB 연결 끊김")

    with monkeypatch.context() as broken:
        broken.setattr(trips, "save_run_result", raise_db_error)
        run_id = confirm(client, trip, "places").json()["run"]["id"]
    assert left(client) == (before[0] - 1, 0)
    polled = client.get(f"/api/v2/trips/{trip_id}/runs/{run_id}").json()
    assert (polled["status"], polled["charged"], left(client)) == ("failed", False, before)

    # 서버가 다시 시작돼 끊긴 실행도 같다
    trips.create_run(UUID(trip_id), "routes", None, 2, AiCharge(OWNER.id, korea_today()))
    assert left(client) == (before[0] - 1, 0)
    assert client.app.state.runner.fail_interrupted_runs() == 1
    assert (restore(client, trip_id)["run"]["charged"], left(client)) == (False, before)


def test_confirm_without_changed_days_does_not_use_credit(client):
    trip = create_trip(client)
    confirm(client, trip, "places")
    trip = restore(client, trip["trip"]["id"])
    edited = edit(client, trip["trip"]["id"], 3, "places", trip["trip"]["places"]).json()
    before = credits(client)["balance"]

    # 바뀐 날이 없어 AI 없이 넘어가는 확정은 세지 않는다
    assert confirm(client, edited, "places").status_code == 200
    assert credits(client)["balance"] == before


def test_unlimited_account_does_not_use_credits(client, trips):
    client.app.state.unlimited_ai_users = frozenset({OWNER.id})
    assert credits(client) == {"unlimited": True, "balance": None, "free_left": None, "max_trip_days": 5}

    # 마스터 계정은 사용권을 쓰지 않는다
    trip = create_trip(client)
    assert confirm(client, trip, "places").status_code == 202
    assert (trip["run"]["charged"], trips.credits.rows) == (False, {})

    # AI 최대 일수는 마스터 계정도 똑같이 지킨다
    assert client.post("/api/v2/trips", json=trip_payload(departure_date="2027-01-20")).status_code == 422


def test_ai_trip_is_limited_to_ai_max_days(client, trips):
    # 5일(1월 15~19일)까지 만든다
    assert client.post("/api/v2/trips", json=trip_payload(departure_date="2027-01-19")).status_code == 201
    trip_count, run_count, balance = len(trips.trips), len(trips.runs), credits(client)["balance"]

    # 6일은 여행도 실행도 만들지 않고 사용권도 쓰지 않는다
    six_days = trip_payload(departure_date="2027-01-20")
    response = client.post("/api/v2/trips", json=six_days)
    assert (response.status_code, response.json()["detail"]) == (422, "AI 일정은 최대 4박 5일까지 만들 수 있어요.")
    assert (len(trips.trips), len(trips.runs), credits(client)["balance"]) == (trip_count, run_count, balance)

    # 최대 일수를 8일로 두면 만든다
    client.app.state.ai_max_trip_days = 8
    assert client.post("/api/v2/trips", json=six_days).status_code == 201


def test_ai_trip_longer_than_ai_max_days_stays_usable(client, trips):
    # 최대 일수를 줄이기 전에 만든 6일 AI 계획(3일 계획의 출국일을 늘리고 뒤 사흘은 빈 날로 둔다)
    trip_id = create_trip(client)["trip"]["id"]
    stored = trips.trips[UUID(trip_id)]
    trips.trips[UUID(trip_id)] = stored.model_copy(update={
        "input": {**stored.input, "departure_date": "2027-01-20"},
        "places": {**stored.places, "days": [*stored.places["days"], *empty_days(6)[3:]]},
    })

    # 여행과 내 여행 목록이 그대로 열리고 동선도 만들 수 있다
    trip = restore(client, trip_id)
    assert len(trip["trip_days"]) == 6
    assert client.get("/api/v2/trips", params={"limit": 6}).json()["total"] == 1
    assert confirm(client, trip, "places").status_code == 202
    assert restore(client, trip_id)["trip"]["stage"] == "routes"
