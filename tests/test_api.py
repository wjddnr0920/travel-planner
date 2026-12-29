"""새 API 서버(가짜 서비스·메모리 저장소 사용, 실행은 요청 안에서 바로 끝낸다)."""

import copy
from datetime import date, datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from backend.api.app import create_app
from backend.api.auth import LOGIN_REQUIRED_ERROR, AuthUser, current_user
from backend.api.runner import INTERRUPTED_RUN_ERROR, RUN_RECORD_ERROR, TripRunner
from backend.api.trips import (
    ACTIVE_RUN_ERROR,
    AI_NOT_OPEN_ERROR,
    NO_AI_CREDITS_ERROR,
    NO_ITINERARY_ERROR,
    STALE_REVISION_ERROR,
)
from backend.graphs.route_stage import ROUTE_DAY_FAILURE_REASON
from backend.repositories.ai_credits import AiCharge, korea_today
from tests.fakes import (
    BASE_LAT,
    BASE_LNG,
    PLACES,
    FakeTripRepository,
    ImmediateExecutor,
    city_planning_response,
    fail_second_day_route,
    meal_stop,
    place_planning_response,
    route_optimization_response,
    visit_stop,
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
    app.state.ai_enabled = True
    app.state.unlimited_ai_users = frozenset()
    app.state.ai_max_trip_days = 5
    app.state.show_post_links = False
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


def make_routes(client, trip: dict, **fields):
    # 화면이 가진 revision으로 AI 동선을 만든다. days를 주면 그 일차만 다시 만든다
    return client.post(
        f"/api/v2/trips/{trip['trip']['id']}/routes", json={"revision": trip["trip"]["revision"], **fields},
    )


def make_schedule(client, trip: dict):
    return client.post(f"/api/v2/trips/{trip['trip']['id']}/schedule", json={"revision": trip["trip"]["revision"]})


def routed_trip(client) -> dict:
    # AI 동선까지 만든 여행(revision 3)을 복원한 결과
    trip = create_trip(client)
    make_routes(client, trip)
    return restore(client, trip["trip"]["id"])


def scheduled_trip(client) -> dict:
    # 시간표까지 만든 여행(revision 4)을 복원한 결과
    trip = routed_trip(client)
    make_schedule(client, trip)
    return restore(client, trip["trip"]["id"])


# 저장할 때 일정과 함께 보내는 날짜·시각·페이스
SETTING_FIELDS = (
    "entry_date", "departure_date", "entry_time", "departure_time", "daily_start_time", "daily_end_time", "pace",
)


def settings_of(trip: dict) -> dict:
    return {field: trip["trip"]["input"][field] for field in SETTING_FIELDS}


def save(client, trip: dict, itinerary: dict | None = None, **settings):
    # 화면이 가진 여행에 고친 일정과 날짜·시각·페이스를 저장한다
    return client.patch(
        f"/api/v2/trips/{trip['trip']['id']}",
        json={
            "revision": trip["trip"]["revision"],
            "input": {**settings_of(trip), **settings},
            "itinerary": itinerary or trip["trip"]["itinerary"],
        },
    )


def visit(place_id: str, kind: str = "attraction", **fields) -> dict:
    # 일정에 넣는 들를 곳(JSON)
    return visit_stop(place_id, kind, **fields).model_dump(mode="json")


def meal(meal_type: str, restaurant_id: str | None = "1", google_place_id: str | None = None, **fields) -> dict:
    # 일정에 넣는, 사용자가 고른 식당의 식사(JSON)
    return meal_stop(meal_type, restaurant_id, google_place_id, **fields).model_dump(mode="json")


def visit_ids(trip: dict) -> list[list[str]]:
    # 일차별 들를 곳의 장소 ID
    return [
        [stop["place_id"] for stop in day["stops"] if stop["kind"] != "meal"] for day in trip["trip"]["itinerary"]["days"]
    ]


def schedule_days(trip: dict) -> list[int]:
    return [route["day"] for route in trip["trip"]["schedule"]["daily_routes"]]


def fail(prompt: str) -> dict:
    raise RuntimeError("LLM 호출 실패")


def fail_lookup_on(services, monkeypatch, failing_date: date) -> None:
    # 그 날짜의 교통 조회만 오류를 낸다
    lookup = services.transit.lookup

    def failing_lookup(origin, destination, departure_at):
        if departure_at.date() == failing_date:
            raise RuntimeError("교통 조회 오류")
        return lookup(origin, destination, departure_at)

    monkeypatch.setattr(services.transit, "lookup", failing_lookup)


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
    # 장소를 일차별로 나눈 일정만 저장하고 사용자가 고치기를 기다린다. 동선과 시간표는 만들어 달라고 해야 만든다
    assert (trip["stage"], trip["revision"], restored["status"]) == ("plan", 2, "review")
    assert trip["input"]["visit_places"][0]["place_id"] == "pid-castle"
    assert trip["itinerary"]["hotel"]["place_id"] == "pid-hotel"
    assert visit_ids(restored) == [["pid-dotonbori"], ["pid-castle", "pid-kuromon", "pid-shinsaibashi"], ["pid-ebisubashi"]]
    # 화면이 쓰도록 여행 입력으로 계산한 일차 정보를 함께 준다
    assert [(day["day"], day["move_only"], day["meals"]) for day in restored["trip_days"]] == [
        (1, False, ["lunch", "dinner"]), (2, False, ["lunch", "dinner"]), (3, False, ["lunch", "dinner"]),
    ]
    assert (trip["ai_routed"], trip["schedule"], restored["changed_days"]) == (False, None, None)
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
    assert (restored["trip"]["stage"], restored["trip"]["itinerary"], restored["status"]) == ("input", None, "failed")
    assert (restored["run"]["status"], restored["run"]["error"]) == ("failed", "LLM 호출 실패")

    # 일정이 없어 고치거나 동선·시간표를 만들 수 없다
    draft = {"days": []}
    check = {"goal": "routes", "input": settings_of(restored)}
    for response in (
        save(client, restored, draft), make_routes(client, restored), make_schedule(client, restored),
        client.post(f"/api/v2/trips/{trip_id}/check", json=check),
    ):
        assert (response.status_code, response.json()["detail"]) == (409, NO_ITINERARY_ERROR), response.request.url

    # 외부 서비스가 다시 되면 같은 단계를 다시 실행한다
    services.llm.responses["city_planning"] = city_planning_response
    response = client.post(f"/api/v2/trips/{trip_id}/runs/{run_id}/retry", json={"revision": 1})

    assert response.status_code == 202
    assert response.json()["run"]["stage"] == "places"
    retried = restore(client, trip_id)
    assert (retried["trip"]["stage"], retried["status"]) == ("plan", "review")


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
    assert [(day["day"], day["move_only"], day["meals"]) for day in response.json()] == [
        (1, True, []), (2, False, ["lunch", "dinner"]), (3, True, []),
    ]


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


def test_browse_restaurants_list_every_prefecture(client):
    body = client.get("/api/v2/browse-restaurants").json()

    # 도도부현 목록과 같은 값을 전국에서 한 번에 준다. 도시를 모르는 곳은 null이다
    assert [(item["restaurant_id"], item["prefecture"], item["city"]) for item in body["restaurants"]] == [
        ("1", "Osaka", "Osaka"),
        ("2", "Osaka", None),
        ("5", "Hyogo", "Kobe"),
    ]
    assert body["restaurants"][:2] == client.get("/api/v2/restaurant-regions/Osaka").json()["restaurants"]


def test_map_restaurants_list_every_prefecture_with_map_fields(client):
    body = client.get("/api/v2/restaurants").json()

    # 도도부현과 상관없이 모두 주고(교토의 4번도), 지도에 찍고 거르는 데 필요한 것만 담는다
    assert [item["restaurant_id"] for item in body["restaurants"]] == ["1", "2", "4"]
    assert all(
        set(item) == {"restaurant_id", "name", "scope", "category", "latitude", "longitude"} for item in body["restaurants"]
    )


def test_restaurant_matches_find_our_restaurants_by_place_id(client):
    body = client.get("/api/v2/restaurant-matches", params={"place_id": ["g-2", "모르는 장소", "g-1"]}).json()

    # DB에 있는 식당만 돌려주고, 일차에 넣는 데 필요한 것과 후기 수를 함께 준다
    assert {item["google_place_id"]: item["review_count"] for item in body["restaurants"]} == {"g-1": 1, "g-2": 0}
    assert set(body["restaurants"][0]) == {
        "restaurant_id", "google_place_id", "name", "address", "scope", "category", "latitude", "longitude", "review_count",
    }
    assert client.get("/api/v2/restaurant-matches", params={"place_id": ["모르는 장소"]}).json() == {"restaurants": []}


def test_restaurant_matches_accept_one_result_list_at_a_time(client):
    # 구글 결과 목록이 한 번에 주는 20곳까지만 받고, 장소 ID가 없으면 받지 않는다
    twenty = client.get("/api/v2/restaurant-matches", params={"place_id": [f"p-{index}" for index in range(20)]})
    too_many = client.get("/api/v2/restaurant-matches", params={"place_id": [f"p-{index}" for index in range(21)]})
    nothing = client.get("/api/v2/restaurant-matches")

    assert [response.status_code for response in (twenty, too_many, nothing)] == [200, 422, 422]


def test_restaurant_detail_and_unknown_restaurant(client):
    detail = client.get("/api/v2/restaurants/1")
    missing = client.get("/api/v2/restaurants/999")

    assert detail.status_code == 200
    body = detail.json()
    # 일정 화면에서 일차에 넣을 때 쓰는 Google 장소 ID
    assert body["google_place_id"] == "g-1"
    assert body["opening_hours"][0] == {"day_of_week": 0, "status": "open", "intervals": [[660, 1320]]}
    # 평가가 없는 글은 평가와 문장이 비어 있다. 원문 링크를 보여 주지 않는 서버라 주소도 비어 있다
    assert [(post["sentiment"], post["text"], post["post_url"]) for post in body["posts"]] == [
        ("만족", "국물이 진하고 면이 쫄깃하다는 후기예요.", None),
        (None, None, None),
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
            "text": "국물이 진하고 면이 쫄깃하다는 후기예요.", "post_url": None,
        }
    ]
    # 메인 화면에는 후기 12개를 고른다
    assert services.restaurants.review_sample_limits == [12]


def test_post_links_only_on_server_that_shows_them(client):
    # 개발용처럼 원문 링크를 보여 주는 서버는 식당 정보와 메인 후기에 원문 게시글 주소를 넣는다
    client.app.state.show_post_links = True

    posts = client.get("/api/v2/restaurants/1").json()["posts"]
    samples = client.get("/api/v2/restaurant-review-samples").json()

    assert [post["post_url"] for post in posts] == ["https://example.com/posts/2", "https://example.com/posts/1"]
    assert [sample["post_url"] for sample in samples] == ["https://example.com/posts/2"]


def test_trip_photos_ask_itinerary_then_schedule(client, services):
    trip = scheduled_trip(client)
    itinerary = trip["trip"]["itinerary"]
    # 시간표를 만든 뒤 1일차 도톤보리를 빼고 카페를 넣는다. 3일차에는 AI가 동선에서 뺀 곳이 있다
    itinerary["days"][0]["stops"][0] = visit("pid-cafe", "cafe")
    itinerary["days"][2]["excluded"] = [{"place": visit("pid-out"), "reason": "시간이 부족해요"}]
    saved = save(client, trip, itinerary).json()

    photos = client.get(f"/api/v2/trips/{saved['trip']['id']}/photos").json()["photos"]

    [requested] = services.place_photos.requests
    expected = [
        stop["place_id"] if stop["kind"] != "meal" else stop["restaurant"]["google_place_id"]
        for day in itinerary["days"]
        for stop in day["stops"]
    ]
    # 일정의 들를 곳(뺀 곳 포함)과 식당, 시간표에만 남은 도톤보리를 묻고, 같은 장소는 한 번만 묻는다
    assert set(requested) == {*expected, "pid-out", "pid-dotonbori"}
    assert len(requested) == len(set(requested))
    assert (requested[0], requested[-1]) == ("pid-cafe", "pid-dotonbori")
    # 숙소·공항은 묻지 않는다
    assert {"pid-hotel", "pid-kix"}.isdisjoint(requested)
    assert photos["pid-cafe"]["small_url"] == "https://photos.test/pid-cafe/small.jpg"


def test_trip_photos_skip_place_of_meal_without_restaurant(client, services):
    # 맞는 식당이 없는 식사는 앞 장소(여기서는 숙소) 주변으로 시간표에 들어가고, 그 장소의 사진은 묻지 않는다
    trip = ready_manual_trip(client, services, [[meal("lunch", chosen=False, restaurant=None)], [visit("pid-a")], []])
    make_schedule(client, trip)

    client.get(f"/api/v2/trips/{trip['trip']['id']}/photos")

    assert services.place_photos.requests == [["pid-a"]]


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


def test_routes_and_schedule_run_one_stage_at_a_time(client):
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]

    response = make_routes(client, trip)

    # 응답은 실행 결과를 기다리지 않은 새 실행(B 동선 계획)
    assert response.status_code == 202
    assert (response.json()["run"]["stage"], response.json()["run"]["days"], response.json()["status"]) == ("routes", None, "running")
    trip = restore(client, trip_id)
    assert (trip["trip"]["stage"], trip["trip"]["revision"], trip["status"], trip["trip"]["ai_routed"]) == ("plan", 3, "review", True)

    response = make_schedule(client, trip)

    assert (response.status_code, response.json()["run"]["stage"], response.json()["status"]) == (202, "schedule", "running")
    trip = restore(client, trip_id)
    assert (trip["trip"]["stage"], trip["trip"]["revision"], trip["status"], trip["changed_days"]) == ("schedule", 4, "done", [])
    assert schedule_days(trip) == [1, 2, 3]


def test_schedule_is_made_from_itinerary_without_ai_routes(client, services):
    # 장소 계획만 끝난 AI 일정도 동선을 만들지 않고 바로 시간표를 만든다. 식사는 없다
    trip = create_trip(client)

    assert make_schedule(client, trip).status_code == 202

    trip = restore(client, trip["trip"]["id"])
    assert (trip["trip"]["stage"], trip["status"], trip["trip"]["ai_routed"]) == ("schedule", "done", False)
    assert services.llm.prompts["route_optimization"] == []
    blocks = [block for route in trip["trip"]["schedule"]["daily_routes"] for block in route["daily_schedule"]]
    assert [(block["title"], block["minutes"]) for block in blocks if block["type"] == "visit"] == [
        ("도톤보리", 60), ("오사카성", 60), ("구로몬 시장", 60), ("신사이바시", 60), ("에비스바시", 60),
    ]
    assert all(block["type"] != "meal" for block in blocks)


def test_routes_with_days_recalculate_only_those_days(client, services):
    trip = routed_trip(client)
    services.llm.prompts["route_optimization"].clear()

    # 2일차만 다시 최적화한다. 중복은 하나로 친다
    run = make_routes(client, trip, days=[2, 2]).json()["run"]

    assert run["days"] == [2]
    assert len(services.llm.prompts["route_optimization"]) == 1
    again = restore(client, trip["trip"]["id"])
    days, before = again["trip"]["itinerary"]["days"], trip["trip"]["itinerary"]["days"]
    assert (days[0], days[2]) == (before[0], before[2])


def test_routes_reject_days_outside_trip_or_move_only(client, services):
    # 21:00 입국이라 1일차는 이동만 하는 날
    def respond(prompt: str) -> dict:
        response = place_planning_response(prompt)
        response["day_place_plans"] = [plan for plan in response["day_place_plans"] if plan["day"] != 1]
        return response

    services.llm.responses["place_planning"] = respond
    created = client.post("/api/v2/trips", json=trip_payload(entry_time="21:00")).json()
    trip = restore(client, created["trip"]["id"])

    response = make_routes(client, trip, days=[1, 2, 9])
    assert (response.status_code, response.json()["detail"]) == (422, "동선을 만들 수 없는 날이 있습니다: 1일차, 9일차")
    assert make_routes(client, trip, days=[]).status_code == 422
    # 날을 고르지 않으면 이동만 하는 날을 뺀 모든 날이다
    assert make_routes(client, trip).status_code == 202
    assert [day["ai_routed"] for day in restore(client, trip["trip"]["id"])["trip"]["itinerary"]["days"]] == [False, True, True]


def test_changes_are_rejected_with_stale_revision_or_active_run(client, trips):
    trip = create_trip(client)
    trip_id = UUID(trip["trip"]["id"])

    # 화면이 옛 revision을 들고 있는 경우
    stale = {**trip, "trip": {**trip["trip"], "revision": 1}}
    for request in (save, make_routes, make_schedule):
        response = request(client, stale)
        assert (response.status_code, response.json()["detail"]) == (409, STALE_REVISION_ERROR)

    # 다른 탭에서 먼저 만들기를 눌러 대기 중인 실행이 있는 경우
    trips.create_run(trip_id, "routes", None, 2, None)
    for request in (save, make_routes, make_schedule):
        response = request(client, trip)
        assert (response.status_code, response.json()["detail"]) == (409, ACTIVE_RUN_ERROR)
    # 거절한 요청은 문서를 바꾸지 않는다
    assert trips.get_trip(trip_id).revision == 2


def test_edit_keeps_schedule_and_reports_changed_days(client, services):
    trip = scheduled_trip(client)
    itinerary = copy.deepcopy(trip["trip"]["itinerary"])
    # 할 일만 고치면 시간표는 그대로 쓴다
    itinerary["days"][0]["stops"][0]["planned_activity"] = "직접 고친 활동"

    saved = save(client, trip, itinerary)

    assert saved.status_code == 200
    edited = saved.json()
    assert (edited["trip"]["stage"], edited["trip"]["revision"], edited["status"], edited["changed_days"]) == ("schedule", 5, "done", [])
    assert edited["trip"]["itinerary"]["days"][0]["stops"][0]["planned_activity"] == "직접 고친 활동"

    # 2일차 신사이바시를 1일차로 옮기면 두 날의 시간표를 다시 만들어야 한다. 예전 시간표는 남는다
    moved = itinerary["days"][1]["stops"].pop(3)
    assert moved["place_id"] == "pid-shinsaibashi"
    itinerary["days"][0]["stops"].append(moved)
    edited = save(client, edited, itinerary).json()
    assert (edited["trip"]["stage"], edited["status"], edited["changed_days"]) == ("plan", "review", [1, 2])
    assert edited["trip"]["schedule"] == trip["trip"]["schedule"]

    # 바뀐 1·2일차 시간표만 다시 만든다
    services.transit.calls.clear()
    response = make_schedule(client, edited)
    assert (response.status_code, response.json()["run"]["days"]) == (202, [1, 2])
    assert {departure_at.date() for _, _, departure_at in services.transit.calls} == {date(2027, 1, 15), date(2027, 1, 16)}
    again = restore(client, trip["trip"]["id"])
    assert (again["trip"]["stage"], again["status"], again["changed_days"]) == ("schedule", "done", [])
    assert again["trip"]["schedule"]["daily_routes"][2] == trip["trip"]["schedule"]["daily_routes"][2]


def test_schedule_without_changed_days_does_not_run(client, trips):
    trip = scheduled_trip(client)
    run_count = len(trips.runs)

    response = make_schedule(client, trip)

    # 실행하지 않고 지금 시간표를 그대로 돌려준다. 응답의 실행은 지금 시간표를 만든 실행이다
    assert response.status_code == 200
    kept = response.json()
    assert (kept["trip"], kept["run"]["id"], kept["status"]) == (trip["trip"], trip["run"]["id"], "done")
    assert len(trips.runs) == run_count


def test_failed_schedule_day_is_made_again(client, services, monkeypatch):
    # 3일차 교통 조회가 실패해 3일차 시간표가 없는 여행
    with monkeypatch.context() as broken:
        fail_lookup_on(services, broken, date(2027, 1, 17))
        trip = scheduled_trip(client)
    assert ([failure["day"] for failure in trip["trip"]["schedule"]["failed_schedule_days"]], schedule_days(trip)) == ([3], [1, 2])
    # 일정을 고치지 않았으니 시간표까지 만든 여행으로 본다. 만들지 못한 날은 다시 만들 날이다
    assert (trip["trip"]["stage"], trip["status"], trip["changed_days"]) == ("schedule", "done", [3])
    # 다른 날을 고치면 일정 단계로 돌아간다
    itinerary = copy.deepcopy(trip["trip"]["itinerary"])
    itinerary["days"][0]["stops"].reverse()
    itinerary["days"][0]["stops"] = [stop for stop in itinerary["days"][0]["stops"] if stop["kind"] != "meal"]
    edited = save(client, trip, itinerary).json()
    assert (edited["trip"]["stage"], edited["status"], edited["changed_days"]) == ("plan", "review", [1, 3])

    # 시간표를 다시 만들면 고친 날과 실패한 날만 만든다
    response = make_schedule(client, edited)

    assert (response.status_code, response.json()["run"]["days"]) == (202, [1, 3])
    trip = restore(client, trip["trip"]["id"])
    assert (trip["trip"]["schedule"]["failed_schedule_days"], schedule_days(trip), trip["status"]) == ([], [1, 2, 3], "done")


def test_replanned_day_needs_new_schedule(client, services):
    trip = scheduled_trip(client)
    itinerary = trip["trip"]["itinerary"]
    # 2일차 점심에 식당을 직접 고르고 다시 최적화해도 그 식당이 점심에 그대로 있다
    itinerary["days"][1]["stops"][1] = meal("lunch", None, "pid-map")
    trip = save(client, trip, itinerary).json()

    assert make_routes(client, trip, days=[2]).status_code == 202

    trip = restore(client, trip["trip"]["id"])
    lunch = next(stop for stop in trip["trip"]["itinerary"]["days"][1]["stops"] if stop["kind"] == "meal")
    assert (lunch["meal_type"], lunch["restaurant"]["google_place_id"], lunch["chosen"], lunch["planned_start"]) == (
        "lunch", "pid-map", True, "12:00",
    )
    # 동선을 바꾼 날의 시간표는 예전 것이라 다시 만들어야 한다
    assert (trip["trip"]["stage"], trip["changed_days"]) == ("plan", [2])


def edited_itinerary(trip: dict, change) -> dict:
    itinerary = copy.deepcopy(trip["trip"]["itinerary"])
    change(itinerary)
    return itinerary


def rejected_edit(client, trip: dict, change) -> str:
    # 일정을 고쳐 저장을 요청하고 거절 이유를 돌려준다
    response = save(client, trip, edited_itinerary(trip, change))
    assert response.status_code == 422, response.json()
    return response.json()["detail"]


def test_edit_rejects_invalid_itinerary(client, trips):
    # 1일차 도톤보리, 2일차 오사카성(요청 장소 R1)·구로몬 시장·신사이바시, 3일차 에비스바시, 공항은 간사이
    trip = create_trip(client)

    def stops(itinerary: dict, day: int) -> list[dict]:
        return itinerary["days"][day - 1]["stops"]

    cases = {
        # 일차가 빠졌거나 순서가 다른 경우
        "모든 일차를 순서대로 한 번씩 넣어 주세요.": [
            lambda itinerary: itinerary["days"].pop(), lambda itinerary: itinerary["days"].reverse(),
        ],
        # 2일차 오사카성을 3일차에도 넣은 경우(동선에서 뺀 곳에 있어도 같다)
        "같은 장소가 두 번 들어 있습니다: 오사카성": [
            lambda itinerary: stops(itinerary, 3).append(stops(itinerary, 2)[0]),
            lambda itinerary: itinerary["days"][2]["excluded"].append({"place": stops(itinerary, 2)[0], "reason": "이유"}),
        ],
        # 요청 장소 번호를 다른 장소에 붙이거나 없는 번호를 붙인 경우
        "요청 장소 번호가 요청한 장소와 맞지 않습니다: 도톤보리": [
            lambda itinerary: stops(itinerary, 1)[0].update(request_id="R1"),
            lambda itinerary: stops(itinerary, 1)[0].update(request_id="R9"),
        ],
        "공항 목록에 없는 공항입니다: 없는 공항": [
            lambda itinerary: itinerary["arrival_airport"].update(place_id="pid-unknown", place_name="없는 공항"),
        ],
        # 하루에 점심·저녁은 하나씩이고 점심이 앞이다
        "식당은 하루에 점심과 저녁 하나씩만 넣을 수 있어요: 1일차": [
            lambda itinerary: stops(itinerary, 1).extend([meal("lunch", "1"), meal("lunch", "2")]),
        ],
        "점심은 저녁보다 앞에 있어야 해요: 1일차": [
            lambda itinerary: stops(itinerary, 1).extend([meal("dinner", "1"), meal("lunch", "2")]),
        ],
        # 직접 고친 머무는 시간은 10분~10시간이고, 그 밖의 시간은 하루를 넘지 않는다
        "머무는 시간은 10분부터 10시간까지 정할 수 있어요.": [
            lambda itinerary: stops(itinerary, 1)[0].update(stay={"minutes": 5, "source": "user"}),
            lambda itinerary: stops(itinerary, 1)[0].update(stay={"minutes": 610, "source": "user"}),
            lambda itinerary: stops(itinerary, 1)[0].update(stay={"minutes": 1441, "source": "ai"}),
            lambda itinerary: stops(itinerary, 1)[0].update(stay={"minutes": 1441, "source": "default"}),
        ],
    }
    for reason, changes in cases.items():
        for change in changes:
            assert rejected_edit(client, trip, change) == reason
    # 일정 문서 형식이 아니거나, 식당 ID가 숫자가 아니면 받지 않는다
    assert save(client, trip, {"days": [{"day": 1}]}).status_code == 422
    for stop in (visit("pid-a", "cafe"), meal("lunch", "1")):
        (stop if stop["kind"] == "cafe" else stop["restaurant"])["restaurant_id"] = "1 or 1=1"
        assert save(client, trip, edited_itinerary(trip, lambda itinerary: stops(itinerary, 1).append(stop))).status_code == 422
    # 거절한 요청은 문서를 바꾸지 않는다
    assert trips.get_trip(UUID(trip["trip"]["id"])).revision == 2


def test_same_restaurant_can_be_used_on_several_days(client):
    # AI가 배정한 식당은 여러 날에 다시 나올 수 있고, 식당 바꾸기에서도 다른 날에 있는 식당(들르는 바 포함)을 고를 수 있다
    trip = create_trip(client)

    def change(itinerary: dict) -> None:
        first, second, third = (day["stops"] for day in itinerary["days"])
        first += [meal("lunch", "1", "pid-bar"), meal("dinner", "1", "pid-bar")]
        second.append(meal("dinner", "1", "pid-bar"))
        third.append(visit("pid-bar", "bar"))

    trip = save(client, trip, edited_itinerary(trip, change)).json()
    make_schedule(client, trip)

    # 같은 식당에서 이어 먹으면 옮겨 가지 않는다
    trip = restore(client, trip["trip"]["id"])
    assert trip["status"] == "done", trip["run"]
    legs = trip["trip"]["schedule"]["daily_routes"][0]["transit_legs"]
    between = next(leg for leg in legs if leg["origin"]["meal_type"] == "lunch" and leg["destination"]["meal_type"] == "dinner")
    assert between["move_skipped"] is True


def test_long_ai_stay_can_be_saved_after_editing_activity(client):
    # AI가 정한 시간은 10시간을 넘을 수 있다. 할 일을 고쳐 다시 조사할 곳으로 표시한 뒤에도 계속 저장할 수 있다
    trip = routed_trip(client)

    def stay(trip: dict) -> dict:
        return trip["trip"]["itinerary"]["days"][1]["stops"][0]["stay"]

    long_stay = {"minutes": 660, "source": "ai"}
    trip = save(client, trip, edited_itinerary(
        trip, lambda itinerary: itinerary["days"][1]["stops"][0].update(stay=long_stay),
    )).json()
    assert stay(trip) == long_stay
    trip = save(client, trip, edited_itinerary(
        trip, lambda itinerary: itinerary["days"][1]["stops"][0].update(planned_activity="하루 종일 놀이기구 타기"),
    )).json()
    assert stay(trip) == {"minutes": 660, "source": "default"}

    assert save(client, trip).status_code == 200


def test_edit_keeps_blank_activity_and_stored_ai_notes(client):
    trip = create_trip(client)

    def change(itinerary: dict) -> None:
        # 활동을 지우고, 편집 대상이 아닌 A의 기록은 비워 보낸다
        itinerary["days"][0]["stops"][0]["planned_activity"] = "  "
        itinerary["ai_notes"] = None

    saved = save(client, trip, edited_itinerary(trip, change)).json()["trip"]["itinerary"]

    # 비운 관광지 활동은 빈 칸 그대로 저장하고, 동선을 만들 때 AI가 채운다
    assert saved["days"][0]["stops"][0]["planned_activity"] == ""
    assert saved["ai_notes"] == trip["trip"]["itinerary"]["ai_notes"]


def test_changed_activity_is_researched_again_by_next_routes(client, services):
    trip = routed_trip(client)
    services.stay_time.prompts.clear()

    def change(itinerary: dict) -> None:
        # 2일차 오사카성의 할 일을 고치고, 구로몬 시장은 할 일과 함께 시간도 직접 고친다
        stops = {stop.get("place_id"): stop for stop in itinerary["days"][1]["stops"]}
        stops["pid-castle"]["planned_activity"] = "천수각 안까지 관람해요"
        stops["pid-kuromon"].update(planned_activity="시장에서 간식을 먹어요", stay={"minutes": 90, "source": "user"})

    saved = save(client, trip, edited_itinerary(trip, change)).json()

    # 시간은 그대로 두고 다시 조사할 것으로만 표시한다. 고치지 않은 곳과 직접 고친 시간은 그대로다
    def stays(trip: dict) -> dict[str, tuple[int, str]]:
        return {
            stop["place_id"]: (stop["stay"]["minutes"], stop["stay"]["source"])
            for stop in trip["trip"]["itinerary"]["days"][1]["stops"] if stop["kind"] != "meal"
        }

    assert stays(saved) == {"pid-castle": (50, "default"), "pid-kuromon": (90, "user"), "pid-shinsaibashi": (50, "ai")}
    make_routes(client, saved, days=[2])
    # 다시 최적화할 때 할 일을 고친 오사카성만 조사한다
    [prompt] = services.stay_time.prompts
    assert "천수각 안까지 관람해요" in prompt
    assert stays(restore(client, trip["trip"]["id"])) == {
        "pid-castle": (50, "ai"), "pid-kuromon": (90, "user"), "pid-shinsaibashi": (50, "ai"),
    }


def test_edit_limits_texts_and_places_per_day(client):
    trip = create_manual_trip(client)

    def save_day(stops: list[dict], **document) -> tuple[int, str | None]:
        # 1일차(와 숙소)를 저장하고 상태와 거절 이유를 돌려준다
        nonlocal trip
        itinerary = {**trip["trip"]["itinerary"], "days": [{"day": 1, "stops": stops}], **document}
        response = save(client, trip, itinerary)
        if response.status_code == 200:
            trip = response.json()
        return response.status_code, response.json().get("detail")

    # 활동은 150자, 이름·도시는 200자, 주소는 300자, 하루 장소는 20곳까지 받는다
    longest = {"planned_activity": "가" * 150, "place_name": "나" * 200, "city": "다" * 200, "address": "라" * 300}
    assert save_day([visit(f"pid-{number}", **longest) for number in range(20)]) == (200, None)

    assert save_day([visit("pid-a", place_name="도톤보리", planned_activity="가" * 151)]) == (
        422, "할 일은 150자까지 적을 수 있어요: 도톤보리",
    )
    too_long = (422, "이름이나 주소가 너무 긴 장소가 있어요.")
    for fields in ({"place_name": "가" * 201}, {"city": "가" * 201}, {"address": "가" * 301}):
        assert save_day([visit("pid-a", **fields)]) == too_long, fields
    for fields in ({"name": "가" * 201}, {"address": "가" * 301}):
        restaurant = {**meal("lunch")["restaurant"], **fields}
        assert save_day([{**meal("lunch"), "restaurant": restaurant}]) == too_long, fields
    assert save_day([visit("pid-a")], hotel={**PLACES["난바역 주변 호텔"], "place_name": "가" * 201}) == too_long
    assert save_day([*(visit(f"pid-{number}") for number in range(20)), meal("lunch")]) == (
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
    itinerary = trip["trip"]["itinerary"]
    assert itinerary["days"][0]["stops"][0]["planned_activity"] == "가" * 160

    # 그대로 두면 다른 곳을 고쳐 저장할 수 있고, 고칠 때는 150자 안으로 줄여야 한다
    itinerary["days"][2]["stops"][0]["planned_activity"] = "다리 위에서 사진을 찍어요"
    saved = save(client, trip, itinerary)
    assert saved.status_code == 200
    itinerary["days"][0]["stops"][0]["planned_activity"] = "가" * 159
    response = save(client, saved.json(), itinerary)
    assert (response.status_code, response.json()["detail"]) == (422, "할 일은 150자까지 적을 수 있어요: 도톤보리")


def test_moved_places_use_hours_of_their_new_weekday(client, services):
    trip = create_trip(client)
    itinerary = trip["trip"]["itinerary"]
    # 1일차(금요일)와 2일차(토요일)의 장소를 통째로 맞바꾼다. 날짜는 그대로다
    first, second = itinerary["days"][0]["stops"], itinerary["days"][1]["stops"]
    itinerary["days"][0]["stops"], itinerary["days"][1]["stops"] = second, first

    make_routes(client, save(client, trip, itinerary).json())

    # 옮겨 간 관광지는 새 날짜의 요일 영업시간으로 계산한다
    prompts = services.llm.prompts["route_optimization"]
    friday = next(prompt for prompt in prompts if "여행 날짜: 2027-01-15" in prompt)
    saturday = next(prompt for prompt in prompts if "여행 날짜: 2027-01-16" in prompt)
    assert second[0]["place_name"] in friday
    assert "해당 요일 정규 영업시간: 금요일" in friday and "토요일" not in friday
    assert first[0]["place_name"] in saturday
    assert "해당 요일 정규 영업시간: 토요일" in saturday and "금요일" not in saturday


def route_failed_trip(client, services) -> dict:
    # 2일차 동선 최적화가 실패한 여행(revision 3)을 복원한 결과. 이후 동선 최적화는 성공한다
    services.llm.responses["route_optimization"] = fail_second_day_route
    trip = routed_trip(client)
    services.llm.responses["route_optimization"] = route_optimization_response
    return trip


def failed_days(trip: dict) -> list[int]:
    return [day["day"] for day in trip["trip"]["itinerary"]["days"] if day["route_failure"] is not None]


def test_failed_route_day_keeps_places_until_it_is_made_again(client, services):
    trip = route_failed_trip(client, services)
    assert (trip["trip"]["stage"], trip["status"], failed_days(trip)) == ("plan", "review", [2])
    day = trip["trip"]["itinerary"]["days"][1]
    assert (day["route_failure"], day["ai_routed"], visit_ids(trip)[1]) == (
        ROUTE_DAY_FAILURE_REASON, False, ["pid-castle", "pid-kuromon", "pid-shinsaibashi"],
    )

    # 다른 곳을 고쳐 저장해도 실패한 날은 남는다
    itinerary = trip["trip"]["itinerary"]
    itinerary["days"][2]["stops"][0]["planned_activity"] = "야경 감상"
    trip = save(client, trip, itinerary).json()
    assert failed_days(trip) == [2]

    response = make_routes(client, trip, days=[2])

    assert (response.status_code, response.json()["run"]["days"]) == (202, [2])
    trip = restore(client, trip["trip"]["id"])
    assert (failed_days(trip), trip["trip"]["itinerary"]["days"][1]["ai_routed"]) == ([], True)
    assert trip["trip"]["itinerary"]["days"][2]["stops"][0]["planned_activity"] == "야경 감상"


def test_failed_route_day_can_move_to_other_day(client, services):
    # 일차를 맞바꾸면 실패한 날도 함께 옮겨진다. 실패한 날이 늘지 않으면 저장할 수 있다
    trip = route_failed_trip(client, services)
    itinerary = trip["trip"]["itinerary"]
    second, third = itinerary["days"][1], itinerary["days"][2]
    itinerary["days"][1:] = [{**third, "day": 2}, {**second, "day": 3}]

    trip = save(client, trip, itinerary).json()

    assert failed_days(trip) == [3]
    run = make_routes(client, trip, days=[3]).json()["run"]
    assert (run["days"], run["charged"], failed_days(restore(client, trip["trip"]["id"]))) == ([3], False, [])


def test_edit_cannot_add_failed_route_days(client, services):
    # 실패한 날만 다시 만드는 실행은 횟수를 쓰지 않아, 화면이 다른 날을 실패한 날로 보내도 저장하지 않는다
    trip = route_failed_trip(client, services)

    def fail_every_day(itinerary: dict) -> None:
        for day in itinerary["days"]:
            day["route_failure"] = ROUTE_DAY_FAILURE_REASON

    trip = save(client, trip, edited_itinerary(trip, fail_every_day)).json()

    assert failed_days(trip) == [2]
    assert make_routes(client, trip, days=[1, 2]).json()["run"]["charged"] is True


def test_overwriting_rerouted_day_drops_its_failure(client, services):
    # 2일차 동선이 실패한 일정을 한 탭에서 고치는 동안 다른 탭에서 2일차를 다시 만들었다
    trip = route_failed_trip(client, services)
    edited = edited_itinerary(trip, lambda itinerary: itinerary["days"][0]["stops"][0].update(planned_activity="야경 감상"))
    make_routes(client, trip, days=[2])
    latest = restore(client, trip["trip"]["id"])

    # 고치던 내용으로 덮어쓰면 2일차도 그 탭의 순서로 돌아가고, 이미 다시 만든 날이라 실패 표시는 남지 않는다
    saved = save(client, latest, edited)

    assert saved.status_code == 200, saved.json()
    assert (failed_days(saved.json()), visit_ids(saved.json())[1]) == ([], ["pid-castle", "pid-kuromon", "pid-shinsaibashi"])


def test_excluded_place_can_be_put_back(client, services):
    # 2일차에서 AI가 신사이바시를 뺀 여행
    def respond(prompt: str) -> dict:
        answer = route_optimization_response(prompt)
        if "여행 날짜: 2027-01-16" in prompt:
            answer["ordered_stop_numbers"] = [1, 2]
            answer["excluded_places"] = [{"stop_number": 3, "reason": "시간이 부족해요"}]
            answer["meal_plans"][1].update(after_visit_count=2, anchor_place_number=2)
        return answer

    services.llm.responses["route_optimization"] = respond
    trip = routed_trip(client)
    [excluded] = trip["trip"]["itinerary"]["days"][1]["excluded"]
    assert (excluded["place"]["place_id"], excluded["reason"]) == ("pid-shinsaibashi", "시간이 부족해요")

    # 다시 최적화할 때 뺀 곳도 AI가 살펴보므로 하루 20곳에 함께 센다(지금 순서 4칸과 뺀 곳 1곳)
    def add_places(count: int):
        return lambda itinerary: itinerary["days"][1]["stops"].extend(visit(f"pid-new-{number}") for number in range(count))

    assert rejected_edit(client, trip, add_places(16)) == "하루에 장소는 20곳까지 넣을 수 있어요: 2일차"
    trip = save(client, trip, edited_itinerary(trip, add_places(15))).json()
    trip = save(client, trip, edited_itinerary(trip, lambda itinerary: itinerary["days"][1].update(
        stops=[stop for stop in itinerary["days"][1]["stops"] if not stop["id"].startswith("stop-pid-new-")],
    ))).json()

    # 다시 넣으면 목록에서 빠진다. 넣으면서 할 일도 고치면 다음에 최적화할 때 관람 시간을 다시 조사한다
    def put_back(itinerary: dict) -> None:
        day = itinerary["days"][1]
        day["stops"].append({**day["excluded"].pop()["place"], "planned_activity": "골목 구경하기"})

    saved = save(client, trip, edited_itinerary(trip, put_back))
    assert saved.status_code == 200
    assert visit_ids(saved.json())[1] == ["pid-castle", "pid-kuromon", "pid-shinsaibashi"]
    assert saved.json()["trip"]["itinerary"]["days"][1]["stops"][-1]["stay"]["source"] == "default"


def test_schedule_is_made_for_day_whose_routes_failed(client, services):
    trip = route_failed_trip(client, services)

    assert make_schedule(client, trip).status_code == 202

    # AI 동선이 실패한 날도 일정의 순서대로 시간표를 만든다
    assert schedule_days(restore(client, trip["trip"]["id"])) == [1, 2, 3]


def test_retry_reruns_interrupted_route_run(client, trips):
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]
    # 동선 실행이 서버 재시작으로 멈춘 경우
    run = trips.create_run(UUID(trip_id), "routes", None, 2, None)
    trips.fail_run_if_active(run.id, INTERRUPTED_RUN_ERROR)
    assert restore(client, trip_id)["status"] == "failed"

    response = client.post(f"/api/v2/trips/{trip_id}/runs/{run.id}/retry", json={"revision": 2})

    assert response.status_code == 202
    trip = restore(client, trip_id)
    assert (trip["trip"]["ai_routed"], trip["trip"]["revision"], trip["status"]) == (True, 3, "review")


def test_run_left_running_by_record_error_fails_on_next_poll(client, trips, monkeypatch):
    trip = create_trip(client)
    trip_id = trip["trip"]["id"]

    # 동선 실행이 결과를 저장하다 DB 오류로 끝나 실행 중으로 남는다
    def raise_db_error(run, result):
        raise RuntimeError("DB 연결 끊김")

    monkeypatch.setattr(trips, "save_run_result", raise_db_error)
    run_id = make_routes(client, trip).json()["run"]["id"]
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
    assert (trip["trip"]["ai_routed"], trip["trip"]["revision"], trip["status"]) == (True, 3, "review")


def test_retry_rejects_runs_that_cannot_be_retried(client, trips):
    trip = create_trip(client)
    trip_id, place_run_id = trip["trip"]["id"], trip["run"]["id"]
    runs_url = f"/api/v2/trips/{trip_id}/runs"

    # 성공한 실행과 없는 실행
    succeeded = client.post(f"{runs_url}/{place_run_id}/retry", json={"revision": 2})
    assert (succeeded.status_code, succeeded.json()["detail"]) == (409, "다시 시도할 수 있는 실행이 아닙니다.")
    assert client.post(f"{runs_url}/{uuid4()}/retry", json={"revision": 2}).status_code == 404

    # 실패한 뒤 일정을 고쳤으면 그 실패는 지난 일이라, 다시 시도 대신 새로 만든다
    run = trips.create_run(UUID(trip_id), "routes", None, 2, None)
    trips.fail_run_if_active(run.id, INTERRUPTED_RUN_ERROR)
    save(client, trip)

    assert restore(client, trip_id)["status"] == "review"
    assert client.post(f"{runs_url}/{run.id}/retry", json={"revision": 3}).status_code == 409


def test_failed_schedule_run_after_schedule_can_be_retried(client, trips):
    # 시간표가 있는 여행의 1일차를 고쳐 다시 만들던 실행이 서버 재시작으로 멈춘 경우
    trip = scheduled_trip(client)
    itinerary = trip["trip"]["itinerary"]
    itinerary["days"][0]["stops"][0]["stay"] = {"minutes": 90, "source": "user"}
    trip = save(client, trip, itinerary).json()
    trip_id = trip["trip"]["id"]
    run = trips.create_run(UUID(trip_id), "schedule", [1], 5, None)
    trips.fail_run_if_active(run.id, INTERRUPTED_RUN_ERROR)
    assert (restore(client, trip_id)["status"], restore(client, trip_id)["trip"]["stage"]) == ("failed", "plan")

    response = client.post(f"/api/v2/trips/{trip_id}/runs/{run.id}/retry", json={"revision": 5})

    # 같은 단계·같은 일차로 다시 만든다
    assert (response.status_code, response.json()["run"]["stage"], response.json()["run"]["days"]) == (202, "schedule", [1])
    assert (restore(client, trip_id)["status"], restore(client, trip_id)["changed_days"]) == ("done", [])


NO_SETTINGS = dict.fromkeys(SETTING_FIELDS)
NO_TIMES = dict.fromkeys(("entry_time", "departure_time", "daily_start_time", "daily_end_time"))


def empty_days(count: int) -> list[dict]:
    return [{"day": day, "stops": []} for day in range(1, count + 1)]


def manual_draft(days: list[list[dict]] | int = 1, anchors: dict | None = None, **fields) -> dict:
    # 화면의 직접 일정 초안(오사카). days는 일차별 칸이거나 빈 일차 수이고, 날짜·시각은 fields로 정한다
    draft_days = empty_days(days) if isinstance(days, int) else [
        {"day": day, "stops": stops} for day, stops in enumerate(days, start=1)
    ]
    return {"input": {"prefecture": "오사카", **fields}, "itinerary": {"days": draft_days, **(anchors or {})}}


def create_manual_trip(client) -> dict:
    # 오사카 직접 일정. 날짜·숙소·공항을 정하지 않은 1일차 하나짜리 초안을 저장해 만든다
    return client.post("/api/v2/trips/manual", json=manual_draft()).json()


def airport_info(services, code: str) -> dict:
    # 공항 목록의 공항을 일정 문서의 공항 형태로 바꾼다
    airport = next(airport for airport in services.airports.list_candidates() if airport.airport_code == code)
    return airport.model_dump(exclude={"airport_code"})


def trip_times(**fields) -> dict:
    # 10:00 입국, 18:00 출국(16:00 공항 도착 마감), 09:00~21:00, 빼곡
    return {
        "entry_time": "10:00:00", "departure_time": "18:00:00", "daily_start_time": "09:00:00", "daily_end_time": "21:00:00",
        "pace": "빼곡", **fields,
    }


def ready_manual_trip(client, services, days: list[list[dict]], **times) -> dict:
    # 날짜(2027-01-15부터 days의 일차 수만큼)·시각·난바 호텔·간사이 공항을 정한 오사카 직접 일정. times로 시각 일부를 바꾸거나 비운다
    airport = airport_info(services, "KIX")
    response = client.post("/api/v2/trips/manual", json=manual_draft(
        days,
        {"hotel": PLACES["난바역 주변 호텔"], "arrival_airport": airport, "departure_airport": airport},
        entry_date="2027-01-15", departure_date=f"2027-01-{14 + len(days)}", **trip_times(**times),
    ))
    assert response.status_code == 201, response.json()
    return response.json()


def manual_days() -> list[list[dict]]:
    # 1일차 도톤보리와 점심으로 고른 DB 식당 1, 2일차 구로몬 시장·신사이바시·지도에서 고른 카페와 저녁 식당, 3일차 에비스바시
    return [
        [visit("pid-dotonbori", place_name="도톤보리"), meal("lunch", "1")],
        [
            visit("pid-kuromon", place_name="구로몬 시장"), visit("pid-shinsaibashi", place_name="신사이바시"),
            visit("pid-cafe", "cafe", place_name="지도에서 고른 카페"), meal("dinner", None, "pid-map"),
        ],
        [visit("pid-ebisubashi", place_name="에비스바시")],
    ]


def rejected_detail(response) -> str:
    # 거절한 이유. 요청 형식 검증(FastAPI)이면 첫 번째 이유다
    assert response.status_code == 422, response.json()
    detail = response.json()["detail"]
    return detail if isinstance(detail, str) else detail[0]["msg"].removeprefix("Value error, ")


def test_create_manual_trip_saves_draft_without_run(client, trips, services):
    # 초안: 날짜를 정하지 않은 2일, 1일차 도톤보리, 숙소와 입국 공항
    draft = manual_draft(
        [[visit("pid-dotonbori")], []],
        {"hotel": PLACES["난바역 주변 호텔"], "arrival_airport": airport_info(services, "KIX")},
    )

    response = client.post("/api/v2/trips/manual", json=draft)

    assert response.status_code == 201
    created = response.json()
    trip = created["trip"]
    # 실행 없이 일정 단계로 시작하고, 초안의 일정을 그대로 저장한다
    assert (trip["mode"], trip["stage"], trip["revision"], created["run"], created["status"]) == ("manual", "plan", 1, None, "review")
    itinerary = trip["itinerary"]
    assert visit_ids(created) == [["pid-dotonbori"], []]
    assert (itinerary["hotel"]["place_id"], itinerary["arrival_airport"]["place_id"], itinerary["departure_airport"]) == (
        "pid-hotel", "pid-kix", None,
    )
    assert itinerary["ai_notes"] is None
    # 날짜와 시각을 정하지 않아 일차 정보를 계산하지 않는다
    assert trip["input"] == {"prefecture": "오사카", **NO_SETTINGS}
    assert (created["trip_days"], trips.runs) == (None, {})

    # 새로고침해도 실행 없이 복원한다
    restored = restore(client, trip["id"])
    assert (restored["run"], restored["status"], restored["trip_days"], restored["changed_days"]) == (None, "review", None, None)


def test_create_manual_trip_checks_draft(client, trips, services):
    def rejected(draft: dict) -> str:
        # 초안으로 만들기를 요청하고 거절 이유를 돌려준다
        return rejected_detail(client.post("/api/v2/trips/manual", json=draft))

    dates = {"entry_date": "2027-01-15", "departure_date": "2027-01-17"}
    # 날짜를 정했으면 그 기간만큼 일차가 있어야 한다
    assert client.post("/api/v2/trips/manual", json=manual_draft(3, **dates)).status_code == 201
    assert rejected(manual_draft(2, **dates)) == "모든 일차를 순서대로 한 번씩 넣어 주세요."

    # 날짜나 시각을 일부만 정했거나, 지역이 비었거나 화면에 없는 지역이면 받지 않는다
    assert rejected(manual_draft(entry_date="2027-01-15")) == "입국일과 출국일은 함께 정해야 합니다."
    assert rejected(manual_draft(3, **dates, entry_time="10:00")) == "입출국 시각과 하루 시작·끝 시각은 함께 정해야 합니다."
    for prefecture in ("", "서울"):
        rejected(manual_draft(prefecture=prefecture))
    # 시각이 기간과 맞지 않으면 받지 않는다
    assert rejected(manual_draft(
        entry_date="2027-01-15", departure_date="2027-01-15", **trip_times(entry_time="15:00", departure_time="09:00"),
    )) == "출국 일시는 입국 일시보다 늦어야 합니다."
    # 날짜를 정하지 않았으면 1일부터 최대 8일까지다
    for day_count in (0, 9):
        assert rejected(manual_draft(day_count)) == "일정은 1일부터 최대 8일까지 만들 수 있습니다."

    # 같은 장소를 두 번 넣었거나, 요청 장소 번호를 붙였거나, 공항 목록에 없는 공항이면 받지 않는다(저장과 같은 규칙)
    assert rejected(manual_draft([[visit("pid-a", place_name="도톤보리")]] * 2)) == "같은 장소가 두 번 들어 있습니다: 도톤보리"
    assert rejected(manual_draft([[visit("pid-a", place_name="도톤보리", request_id="R1")]])) == (
        "요청 장소 번호가 요청한 장소와 맞지 않습니다: 도톤보리"
    )
    unknown = {**airport_info(services, "ITM"), "place_id": "pid-unknown", "place_name": "없는 공항"}
    assert rejected(manual_draft(anchors={"arrival_airport": unknown})) == "공항 목록에 없는 공항입니다: 없는 공항"
    assert len(trips.trips) == 1
    # 동선을 만든 적이 없는 초안에 동선 실패 표시가 있으면 저장하지 않는다
    failed = manual_draft()
    failed["itinerary"]["days"][0]["route_failure"] = "실패"
    assert failed_days(client.post("/api/v2/trips/manual", json=failed).json()) == []


def test_manual_trip_without_dates_saves_days_and_stops(client):
    trip = create_manual_trip(client)
    # 빈 날 둘을 뒤에 더하고 1일차에 도톤보리·지도에서 고른 식당·DB 카페를 넣는다
    days = [
        {"day": 1, "stops": [
            visit("pid-a"), meal("lunch", None, "pid-map"), visit("g-2", "cafe", restaurant_id="2", category="카페"),
        ]},
        *empty_days(3)[1:],
    ]

    response = save(client, trip, {**trip["trip"]["itinerary"], "days": days})

    assert response.status_code == 200
    saved = response.json()
    # 날짜를 정하지 않은 일정은 보낸 일차 수대로 저장하고 여행 입력은 그대로다
    assert (saved["trip"]["revision"], saved["trip"]["input"], saved["trip_days"]) == (2, trip["trip"]["input"], None)
    assert [len(day["stops"]) for day in saved["trip"]["itinerary"]["days"]] == [3, 0, 0]
    # 사용자가 정한 순서와 종류 그대로다
    assert [
        (stop["kind"], stop.get("category"), (stop.get("restaurant") or {}).get("google_place_id"))
        for stop in saved["trip"]["itinerary"]["days"][0]["stops"]
    ] == [("attraction", None, None), ("meal", None, "pid-map"), ("cafe", "카페", None)]

    # 일차는 1일부터 최대 8일까지다
    for day_count in (0, 9):
        rejected = save(client, saved, {**trip["trip"]["itinerary"], "days": empty_days(day_count)})
        assert rejected_detail(rejected) == "일정은 1일부터 최대 8일까지 만들 수 있습니다."


def test_manual_trip_saves_dates_and_times_with_days_of_period(client):
    trip = create_manual_trip(client)
    itinerary = trip["trip"]["itinerary"]

    # 날짜를 2박 3일로 정하면서 일차를 기간만큼 맞춘다. 시각을 정하지 않아 일차 정보는 아직 없다
    dated = save(
        client, trip, {**itinerary, "days": empty_days(3)}, entry_date="2027-01-15", departure_date="2027-01-17",
    ).json()
    assert dated["trip"]["input"] == {
        "prefecture": "오사카", **NO_SETTINGS, "entry_date": "2027-01-15", "departure_date": "2027-01-17",
    }
    assert dated["trip_days"] is None

    # 시각을 정하면 일차별 활동 시간과 끼니를 계산한다
    timed = save(client, dated, **trip_times()).json()
    assert [(day["day"], day["end_by"], day["meals"]) for day in timed["trip_days"]] == [
        (1, "2027-01-15T21:00:00", ["lunch", "dinner"]),
        (2, "2027-01-16T21:00:00", ["lunch", "dinner"]),
        (3, "2027-01-17T16:00:00", ["lunch"]),
    ]

    # 날짜가 있는 일정은 일차만 더할 수 없고, 출국일을 함께 늦춰야 한다
    longer = {**itinerary, "days": empty_days(4)}
    assert rejected_detail(save(client, timed, longer)) == "모든 일차를 순서대로 한 번씩 넣어 주세요."
    extended = save(client, timed, longer, departure_date="2027-01-18")
    assert (extended.status_code, extended.json()["trip"]["input"]["departure_date"]) == (200, "2027-01-18")


def test_edit_rejects_invalid_dates_and_times(client):
    trip = create_manual_trip(client)

    def rejected(entry_date: str, departure_date: str, day_count: int, **times) -> str:
        # 날짜·시각과 그만큼의 일차로 저장을 요청하고 거절 이유를 돌려준다
        return rejected_detail(save(
            client, trip, {**trip["trip"]["itinerary"], "days": empty_days(day_count)},
            entry_date=entry_date, departure_date=departure_date, **times,
        ))

    # 출국일이 입국일보다 앞이거나 최대 기간(7박 8일)을 넘는 경우
    assert rejected("2027-01-17", "2027-01-15", 1) == "출국일은 입국일보다 앞일 수 없습니다."
    assert rejected("2027-01-15", "2027-01-23", 9) == "여행 기간은 최대 7박 8일입니다."
    # 정한 기간과 일차 수가 맞지 않는 경우
    assert rejected("2027-01-15", "2027-01-17", 1) == "모든 일차를 순서대로 한 번씩 넣어 주세요."
    # 당일 여행에서 시각이 기간과 맞지 않는 경우
    assert rejected("2027-01-15", "2027-01-15", 1, **trip_times(entry_time="15:00", departure_time="09:00")) == (
        "출국 일시는 입국 일시보다 늦어야 합니다."
    )
    assert rejected("2027-01-15", "2027-01-15", 1, **trip_times(entry_time="15:00", departure_time="16:00")) == (
        "입국 1시간 뒤부터 출국 2시간 전까지 활동할 수 있는 시간이 없어 일정을 만들 수 없습니다."
    )
    assert restore(client, trip["trip"]["id"])["trip"]["revision"] == 1


@pytest.mark.parametrize("make", [routed_trip, scheduled_trip])
def test_ai_trip_dates_can_be_changed(client, make):
    trip = make(client)
    itinerary = trip["trip"]["itinerary"]

    # 출국일을 하루 늦추고 빈 날을 더한다. 여행 날짜가 바뀌어 시간표는 지우고, 순서와 식당은 남긴다
    longer = {**itinerary, "days": [*itinerary["days"], {"day": 4, "stops": []}]}
    response = save(client, trip, longer, departure_date="2027-01-18")

    assert response.status_code == 200
    moved = response.json()
    assert (moved["trip"]["schedule"], moved["trip"]["stage"], moved["changed_days"], len(moved["trip_days"])) == (None, "plan", None, 4)
    assert moved["trip"]["itinerary"]["days"][:3] == itinerary["days"]
    # 여행 입력의 나머지 칸(지역, 요청 장소 등)은 그대로다
    assert moved["trip"]["input"] == {**trip["trip"]["input"], "departure_date": "2027-01-18"}


def test_changing_times_keeps_schedule_and_marks_changed_days(client):
    trip = scheduled_trip(client)

    # 입국 시각만 바꾸면 시간표는 남고 1일차만 다시 만들 날이다
    saved = save(client, trip, entry_time="11:00:00").json()

    assert (saved["trip"]["schedule"] is not None, saved["trip"]["stage"], saved["changed_days"]) == (True, "plan", [1])


def check(client, trip: dict, goal: str, **settings) -> list[dict]:
    # 만들기 창에서 저장하지 않은 시각·페이스로 만들 수 없는 이유를 미리 본다
    response = client.post(
        f"/api/v2/trips/{trip['trip']['id']}/check", json={"goal": goal, "input": {**settings_of(trip), **settings}},
    )
    assert response.status_code == 200, response.json()
    return response.json()


def test_check_lists_every_problem_without_saving(client, services, trips):
    # 숙소·입국 공항을 정하지 않았고, 저장하지 않은 시각으로는 23:30 입국이라 1일차는 이동만 하는데 장소가 있으며,
    # 16:00 출국(14:00 마감)인 3일차는 점심만 먹을 수 있는데 저녁 식당이 있다
    days = manual_days()
    days[2].append(meal("dinner", "2"))
    trip = ready_manual_trip(client, services, days)
    trip = save(client, trip, {**trip["trip"]["itinerary"], "hotel": None, "arrival_airport": None}).json()
    anchors = [
        {"kind": "missing_hotel", "message": "숙소를 아직 정하지 않았어요."},
        {"kind": "missing_arrival_airport", "message": "입국 공항을 아직 정하지 않았어요."},
    ]
    conflicts = [
        {
            "kind": "move_only_places",
            "message": "23:30에 입국하면 1일차는 공항에서 숙소로 이동만 해요. 1일차 장소 2곳을 다른 날로 옮겨 주세요.",
        },
        {
            "kind": "too_many_restaurants",
            "message": "16:00에 출국하면 3일차는 점심만 먹어요. 저녁 식당을 빼거나 다른 날로 옮겨 주세요.",
        },
    ]
    assert check(client, trip, "routes", entry_time="23:30", departure_time="16:00") == [*anchors, *conflicts]
    # 시간표는 계산에 필요한 것(날짜·시각·숙소·공항·장소)만 보고, 어긋나는 것은 만든 뒤에 안내한다
    assert check(client, trip, "schedule", entry_time="23:30", departure_time="16:00") == anchors
    for goal in ("routes", "schedule"):
        # 시각을 고르기 전에는 시각과 상관없는 이유만 돌려준다
        assert check(client, trip, goal, **NO_TIMES) == anchors
    # 확인은 아무것도 저장하지 않는다
    assert restore(client, trip["trip"]["id"])["trip"] == trip["trip"]

    # 13:00 출국은 3일차가 11:00 마감이라 끼니를 넣을 시간이 없다
    assert check(client, trip, "routes", departure_time="13:00")[-1] == {
        "kind": "too_many_restaurants",
        "message": "13:00에 출국하면 3일차는 식사를 넣을 시간이 없어요. 저녁 식당을 빼거나 다른 날로 옮겨 주세요.",
    }

    # 시각이 기간과 맞지 않으면 일차를 정할 수 없어 그 뒤 조건은 보지 않는다
    day_trip = client.post("/api/v2/trips/manual", json=manual_draft(
        [[visit("pid-a")]], entry_date="2027-01-15", departure_date="2027-01-15",
    )).json()
    assert check(client, day_trip, "routes", **trip_times(entry_time="15:00", departure_time="16:00"))[-1] == {
        "kind": "invalid_times",
        "message": "입국 1시간 뒤부터 출국 2시간 전까지 활동할 수 있는 시간이 없어 일정을 만들 수 없습니다.",
    }
    # 날짜를 정하지 않았고 넣은 곳도 없다. 창에서 보낸 날짜는 쓰지 않는다
    empty = create_manual_trip(client)
    assert [
        problem["kind"]
        for problem in check(client, empty, "schedule", entry_date="2027-01-15", departure_date="2027-01-15", **trip_times())
    ] == ["missing_dates", "missing_hotel", "missing_arrival_airport", "missing_departure_airport", "no_places"]
    assert trips.runs == {}

    # 고칠 것이 없으면 빈 목록이다. 식당만 넣은 일정과 빈 날이 있는 일정도 막지 않는다
    for days in (manual_days(), [[meal("lunch", "1")], [], []]):
        ready = ready_manual_trip(client, services, days)
        assert check(client, ready, "routes") == check(client, ready, "schedule") == []


def test_check_finds_restaurants_closed_at_chosen_meal(client, services):
    # 모든 DB 식당이 17:00에 열고 2번은 그날 쉰다. 지도에서 고른 식당은 조회해 둔 영업시간이 있을 때만 본다
    services.restaurants.open_time = "17:00:00"
    services.restaurants.closed_ids = frozenset({"2"})
    trip = ready_manual_trip(client, services, [
        [visit("pid-a"), meal("lunch", "1"), meal("dinner", "2")],
        [visit("pid-b"), meal("lunch", None, "pid-map"), meal("dinner", "3")],
        [],
    ])
    closed = [
        {
            "kind": "unfit_restaurants",
            "message": "점심 시간에 영업하지 않는 식당이 있어요: 1일차 점심 식당 1. 다른 식당으로 바꾸거나 다른 날로 옮겨 주세요.",
        },
        {
            "kind": "unfit_restaurants",
            "message": "그날 쉬는 식당이 있어요: 1일차 저녁 식당 2. 다른 식당으로 바꾸거나 다른 날로 옮겨 주세요.",
        },
    ]

    assert check(client, trip, "routes") == closed
    assert rejected_detail(make_routes(client, trip)) == " ".join(problem["message"] for problem in closed)
    # 시간표는 막지 않고 만든 뒤에 알린다
    assert check(client, trip, "schedule") == []
    # 2일차만 다시 만들 때는 1일차 식당을 보지 않는다
    assert make_routes(client, trip, days=[2]).status_code == 202

    # 지도에서 고른 식당도 영업시간을 조회해 두었으면 본다(20:00에 여는 곳은 점심에 갈 수 없다)
    services.place_opening_hours.hours["pid-map"] = {"periods": [
        {"open": {"day": day, "hour": 20, "minute": 0}, "close": {"day": day, "hour": 23, "minute": 0}} for day in range(7)
    ]}
    assert rejected_detail(make_routes(client, restore(client, trip["trip"]["id"]), days=[2])) == (
        "점심 시간에 영업하지 않는 식당이 있어요: 2일차 점심 식당 pid-map. 다른 식당으로 바꾸거나 다른 날로 옮겨 주세요."
    )


def test_check_uses_edited_meal_minutes(client, services):
    # 1번 식당은 13:30에 닫는다. 빼곡(60분)이면 점심을 먹을 수 있지만, 직접 180분으로 늘리면 먹을 수 없다
    services.restaurants.close_time = "13:30:00"

    def trip_with(**fields) -> dict:
        return ready_manual_trip(client, services, [[visit("pid-a"), meal("lunch", "1", **fields)], [], []])

    assert check(client, trip_with(), "routes") == []
    assert [problem["kind"] for problem in check(client, trip_with(minutes=180, source="user"), "routes")] == ["unfit_restaurants"]


def test_routes_and_schedule_are_blocked_until_ready(client, services, trips):
    for make in (make_routes, make_schedule):
        assert rejected_detail(make(client, ready_manual_trip(client, services, manual_days(), **NO_TIMES, pace=None))) == (
            "입출국 시각을 정해 주세요."
        )
        assert rejected_detail(make(client, ready_manual_trip(client, services, [[], [], []]))) == (
            "넣은 장소가 없어요. 가고 싶은 장소를 먼저 넣어 주세요."
        )
    # 입출국 시각 때문에 이동만 하는 날에 장소가 있으면 AI 동선만 막는다
    late_entry = ready_manual_trip(client, services, manual_days(), entry_time="23:30:00")
    assert rejected_detail(make_routes(client, late_entry)) == (
        "23:30에 입국하면 1일차는 공항에서 숙소로 이동만 해요. 1일차 장소 2곳을 다른 날로 옮겨 주세요."
    )
    # AI 동선은 여행 페이스도 정해야 한다
    no_pace = ready_manual_trip(client, services, manual_days(), pace=None)
    assert rejected_detail(make_routes(client, no_pace)) == "여행 페이스를 정해 주세요."
    assert trips.runs == {}
    # 시간표는 페이스가 없어도, 이동만 하는 날에 장소가 있어도 만든다
    assert make_schedule(client, no_pace).status_code == 202
    assert make_schedule(client, late_entry).status_code == 202


def test_schedule_tells_what_does_not_fit_the_times(client, services):
    # 23:30 입국이라 1일차는 이동만 하는 날인데 도톤보리와 점심 식당이 있고,
    # 16:00 출국(14:00 마감)이라 점심만 먹는 3일차에 저녁 식당이 있다
    days = manual_days()
    days[2].append(meal("dinner", "2"))
    trip = ready_manual_trip(client, services, days, entry_time="23:30:00", departure_time="16:00:00")

    assert make_schedule(client, trip).status_code == 202

    trip = restore(client, trip["trip"]["id"])
    assert (trip["trip"]["stage"], trip["trip"]["schedule"]["failed_schedule_days"]) == ("schedule", [])
    first, _, last = (route["daily_schedule"] for route in trip["trip"]["schedule"]["daily_routes"])

    def meal_notices(blocks: list[dict]) -> list[str]:
        return [notice["kind"] for block in blocks if block["type"] == "meal" for notice in block["notices"]]

    # 1일차는 공항을 나서는 다음 날 00:30부터 넣은 곳을 들르고, 점심이 한참 늦다고 알린다
    assert [block["title"] for block in first if block["type"] in ("visit", "meal")] == ["도톤보리", "식당 1"]
    assert "late_meal" in meal_notices(first)
    # 3일차 저녁은 한참 이르게 먹는다고 알린다
    assert "early_meal" in meal_notices(last)


def test_trip_longer_than_ai_max_days_cannot_use_ai_routes(client, services, trips):
    too_many_days = {"kind": "too_many_days", "message": "AI 동선은 최대 5일까지인데 지금 일정은 6일이에요."}
    six_days = [*manual_days(), [], [], []]

    # AI 최대 일수(5일)까지는 막지 않는다
    assert check(client, ready_manual_trip(client, services, six_days[:5]), "routes") == []

    # 6일 일정은 저장되고 시간표도 만들 수 있지만, AI 동선은 창이 시각을 고르기 전부터 알리고 만들지 않는다
    trip = ready_manual_trip(client, services, six_days)
    assert check(client, trip, "routes", **NO_TIMES) == check(client, trip, "routes") == [too_many_days]
    assert check(client, trip, "schedule") == []
    assert rejected_detail(make_routes(client, trip)) == too_many_days["message"]
    assert trips.runs == {}
    # 하루씩은 만들 수 있다
    assert make_routes(client, trip, days=[1]).status_code == 202

    # 날짜를 정하기 전에도 일차 수로 미리 알린다
    undated = client.post("/api/v2/trips/manual", json=manual_draft(6)).json()
    assert check(client, undated, "routes")[:2] == [
        {"kind": "missing_dates", "message": "여행 날짜를 아직 정하지 않았어요."}, too_many_days,
    ]

    # 최대 일수를 8일로 두면 6일 일정도 AI 동선을 만든다
    client.app.state.ai_max_trip_days = 8
    assert make_routes(client, restore(client, trip["trip"]["id"])).status_code == 202


def test_manual_trip_runs_ai_routes_and_schedule(client, services):
    trip = ready_manual_trip(client, services, manual_days())
    trip_id = trip["trip"]["id"]

    assert make_routes(client, trip).status_code == 202
    trip = restore(client, trip_id)
    assert (trip["trip"]["stage"], trip["trip"]["ai_routed"], trip["status"]) == ("plan", True, "review")
    days = trip["trip"]["itinerary"]["days"]

    # 비워 둔 관광지 활동은 AI가 채운다. 카페는 활동이 없다
    assert [
        (stop["place_id"], stop["planned_activity"]) for day in days for stop in day["stops"] if stop["kind"] != "meal"
    ] == [
        ("pid-dotonbori", "테스트 활동 1"), ("pid-kuromon", "테스트 활동 2"), ("pid-shinsaibashi", "테스트 활동 3"),
        ("pid-cafe", ""), ("pid-ebisubashi", "테스트 활동 4"),
    ]

    # 고른 식당은 고른 끼니에 그대로 있고, 빈 끼니는 AI가 채운다. 18:00 출국이라 3일차 저녁은 없다
    meals = [
        [(stop["meal_type"], stop["chosen"], stop["restaurant"]["google_place_id"]) for stop in day["stops"] if stop["kind"] == "meal"]
        for day in days
    ]
    assert (meals[0][0], meals[1][1]) == (("lunch", True, "g-1"), ("dinner", True, "pid-map"))
    assert [(meal_type, chosen) for meal_type, chosen, _ in (meals[0][1], meals[1][0], *meals[2])] == [
        ("dinner", False), ("lunch", False), ("lunch", False),
    ]
    # 고른 식당 1번은 이미 쓴 것으로 세어, 먼저 채우는 두 끼니는 2·3번에서 고른다
    assert {meals[0][1][2], meals[1][0][2]} == {"g-2", "g-3"}

    # 지시문: 직접 넣은 곳은 모두 요청 장소이고, 고른 식당이 있는 날만 [고정 식사]를 붙인다
    prompts = {
        day: next(prompt for prompt in services.llm.prompts["route_optimization"] if f"여행 날짜: 2027-01-1{4 + day}" in prompt)
        for day in (1, 2, 3)
    }
    assert "사용자 요청 장소: 아니오" not in "".join(prompts.values())
    assert "계획된 활동: 카페·디저트" in prompts[2]
    assert "끼니: 점심\n식당명: 식당 1\n" in prompts[1] and "그날 영업시간: 11:00~22:00" in prompts[1]
    assert "끼니: 저녁\n식당명: 식당 pid-map\n" in prompts[2] and "그날 영업시간: 미확인" in prompts[2]
    assert "[고정 식사]" not in prompts[3]

    # 시간표까지 만든다
    assert make_schedule(client, trip).status_code == 202
    trip = restore(client, trip_id)
    assert (trip["trip"]["stage"], schedule_days(trip)) == ("schedule", [1, 2, 3])


def test_manual_trip_makes_schedule_without_ai(client, services):
    trip = ready_manual_trip(client, services, manual_days())

    assert make_schedule(client, trip).status_code == 202

    trip = restore(client, trip["trip"]["id"])
    assert (trip["trip"]["stage"], trip["trip"]["ai_routed"], trip["run"]["charged"]) == ("schedule", False, False)
    assert all(prompts == [] for prompts in services.llm.prompts.values())
    assert services.stay_time.prompts == []
    # 정한 순서대로 들르고 머문다
    second = trip["trip"]["schedule"]["daily_routes"][1]["daily_schedule"]
    assert [(block["title"], block["minutes"]) for block in second if block["type"] in ("visit", "meal")] == [
        ("구로몬 시장", 60), ("신사이바시", 60), ("지도에서 고른 카페", 60), ("식당 pid-map", 60),
    ]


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
        ("post", f"/api/v2/trips/{trip_id}/check", {"goal": "routes", "input": settings_of(trip)}),
        ("patch", f"/api/v2/trips/{trip_id}", {**revision, "input": settings_of(trip), "itinerary": trip["trip"]["itinerary"]}),
        ("post", f"/api/v2/trips/{trip_id}/routes", revision),
        ("post", f"/api/v2/trips/{trip_id}/schedule", revision),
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
        ("post", f"/api/v2/trips/{trip_id}/check", {"goal": "routes", "input": settings_of(trip)}),
        ("patch", f"/api/v2/trips/{trip_id}", {**revision, "input": settings_of(trip), "itinerary": trip["trip"]["itinerary"]}),
        ("post", f"/api/v2/trips/{trip_id}/routes", revision),
        ("post", f"/api/v2/trips/{trip_id}/schedule", revision),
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
    assert make_routes(client, trip).status_code == 202
    assert credits(client)["balance"] == 4


def test_ai_credits_run_out(client, trips, monkeypatch):
    day = {"today": date(2027, 1, 15)}
    on_day(monkeypatch, day)
    trip = create_trip(client)
    trips.credits.rows[OWNER.id] = (0, day["today"])
    trip_count, run_count = len(trips.trips), len(trips.runs)

    # 남은 횟수가 없으면 여행도 실행도 만들지 않는다
    for response in (client.post("/api/v2/trips", json=trip_payload()), make_routes(client, trip)):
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
    assert make_routes(client, trip, days=[2]).status_code == 202
    assert credits(client)["balance"] == 4

    # 잘 만든 날을 다시 최적화하면 1회를 쓴다
    trip = restore(client, trip["trip"]["id"])
    assert make_routes(client, trip, days=[1]).status_code == 202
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
        run = make_routes(client, restore(client, trip_id), days=[2]).json()["run"]
        assert (run["charged"], left(client)) == (False, (4, free_left))

    # 무료 횟수를 다 쓰면 실패한 날만 다시 만들 때도 1회를 쓴다. 남은 횟수가 없으면 만들지 않는다
    run = make_routes(client, restore(client, trip_id), days=[2]).json()["run"]
    assert (run["charged"], left(client)) == (True, (3, 0))
    trips.credits.rows[OWNER.id] = (0, korea_today())
    response = make_routes(client, restore(client, trip_id), days=[2])
    assert (response.status_code, response.json()["detail"]) == (429, NO_AI_CREDITS_ERROR)


def test_free_runs_count_failed_runs_and_failed_days_together(client, services):
    trip = route_failed_trip(client, services)
    trip_id, itinerary = trip["trip"]["id"], trip["trip"]["itinerary"]

    # 2일차만 다시 만들던 실행이 통째로 실패한 경우(비운 활동을 AI가 채우지 못함): 무료 1번을 썼고, 돌려줄 사용권은 없다
    for stop in itinerary["days"][1]["stops"]:
        stop["planned_activity"] = ""
    services.llm.responses["activity_filling"] = fail
    edited = save(client, trip, itinerary).json()
    assert make_routes(client, edited, days=[2]).status_code == 202
    failed = restore(client, trip_id)
    assert (failed["status"], failed["run"]["days"], failed["run"]["charged"], left(client)) == ("failed", [2], False, (4, 2))

    # 다시 시도도 실패한 날만 만드는 실행이라 무료 1번을 쓴다
    retry = client.post(f"/api/v2/trips/{trip_id}/runs/{failed['run']['id']}/retry", json={"revision": 4})
    assert (retry.status_code, retry.json()["run"]["charged"], left(client)) == (202, False, (4, 1))

    # 다른 여행의 실행이 실패해 돌려받으면 함께 세어 무료 횟수를 다 쓴다
    services.llm.responses["city_planning"] = fail
    assert (create_trip(client)["run"]["charged"], left(client)) == (False, (4, 0))
    assert (create_trip(client)["run"]["charged"], left(client)) == (True, (3, 0))


def test_schedule_does_not_use_credit_or_free_run(client, services, trips, monkeypatch):
    trip = routed_trip(client)
    trip_id = trip["trip"]["id"]
    trips.credits.rows[OWNER.id] = (0, korea_today())

    # 사용권이 없어도 시간표를 만든다. 2일차 교통 조회는 실패한다
    with monkeypatch.context() as broken:
        fail_lookup_on(services, broken, date(2027, 1, 16))
        response = make_schedule(client, trip)
    assert (response.status_code, response.json()["run"]["charged"], left(client)) == (202, False, (0, 3))

    # 실패한 날을 다시 만들 때도 무료 횟수가 줄지 않는다
    trip = restore(client, trip_id)
    assert [failure["day"] for failure in trip["trip"]["schedule"]["failed_schedule_days"]] == [2]
    run = make_schedule(client, trip).json()["run"]
    assert (run["days"], run["charged"], left(client)) == ([2], False, (0, 3))
    assert restore(client, trip_id)["trip"]["schedule"]["failed_schedule_days"] == []


def test_interrupted_schedule_gives_nothing_back(client, trips):
    trip = scheduled_trip(client)
    trips.credits.free_used[OWNER.id] = 1
    before = left(client)

    # 시간표는 사용권도 무료 횟수도 쓰지 않아 서버가 다시 시작돼 끊겨도 돌려줄 것이 없다
    trips.create_run(UUID(trip["trip"]["id"]), "schedule", [1], trip["trip"]["revision"], None)
    assert client.app.state.runner.fail_interrupted_runs() == 1
    assert (restore(client, trip["trip"]["id"])["status"], left(client)) == ("failed", before)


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
        run_id = make_routes(client, trip).json()["run"]["id"]
    assert left(client) == (before[0] - 1, 0)
    polled = client.get(f"/api/v2/trips/{trip_id}/runs/{run_id}").json()
    assert (polled["status"], polled["charged"], left(client)) == ("failed", False, before)

    # 서버가 다시 시작돼 끊긴 실행도 같다
    trips.create_run(UUID(trip_id), "routes", None, 2, AiCharge(OWNER.id, korea_today()))
    assert left(client) == (before[0] - 1, 0)
    assert client.app.state.runner.fail_interrupted_runs() == 1
    assert (restore(client, trip_id)["run"]["charged"], left(client)) == (False, before)


def test_unlimited_account_does_not_use_credits(client, trips):
    client.app.state.unlimited_ai_users = frozenset({OWNER.id})
    assert credits(client) == {"unlimited": True, "balance": None, "free_left": None, "max_trip_days": 5}

    # 마스터 계정은 사용권을 쓰지 않는다
    trip = create_trip(client)
    assert make_routes(client, trip).status_code == 202
    assert (trip["run"]["charged"], trips.credits.rows) == (False, {})

    # AI 최대 일수는 마스터 계정도 똑같이 지킨다
    assert client.post("/api/v2/trips", json=trip_payload(departure_date="2027-01-20")).status_code == 422


def test_server_without_ai_makes_no_ai_runs(client, trips):
    # AI를 연 동안 동선까지 만든 여행과, 장소 계획만 끝난 뒤 동선 실행이 멈춘 여행
    routed, stopped = routed_trip(client), create_trip(client)
    stopped_url = f"/api/v2/trips/{stopped['trip']['id']}/runs"
    run = trips.create_run(UUID(stopped["trip"]["id"]), "routes", None, 2, None)
    trips.fail_run_if_active(run.id, INTERRUPTED_RUN_ERROR)
    client.app.state.ai_enabled = False
    before = len(trips.trips), len(trips.runs), credits(client)

    # AI 추천 일정 만들기, AI 동선(모든 날·하루), 멈춘 AI 실행 다시 시도를 모두 거절하고 사용권도 쓰지 않는다. 마스터 계정도 같다
    for unlimited in (frozenset(), frozenset({OWNER.id})):
        client.app.state.unlimited_ai_users = unlimited
        for response in (
            client.post("/api/v2/trips", json=trip_payload()),
            make_routes(client, routed),
            make_routes(client, routed, days=[1]),
            client.post(f"{stopped_url}/{run.id}/retry", json={"revision": 2}),
        ):
            assert (response.status_code, response.json()["detail"]) == (403, AI_NOT_OPEN_ERROR)
    client.app.state.unlimited_ai_users = frozenset()
    assert (len(trips.trips), len(trips.runs), credits(client)) == before


def test_server_without_ai_still_makes_schedules(client, services):
    ai_trip = routed_trip(client)
    client.app.state.ai_enabled = False

    # AI로 만든 여행을 고쳐 저장하고 시간표를 만든다. 직접 일정도 처음부터 시간표까지 만든다
    itinerary = ai_trip["trip"]["itinerary"]
    itinerary["days"][0]["stops"][0]["stay"] = {"minutes": 90, "source": "user"}
    edited = save(client, ai_trip, itinerary)
    assert edited.status_code == 200
    for trip in (edited.json(), ready_manual_trip(client, services, manual_days())):
        assert make_schedule(client, trip).status_code == 202
        assert restore(client, trip["trip"]["id"])["trip"]["stage"] == "schedule"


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


def test_ai_trip_longer_than_ai_max_days_stays_usable(client):
    # 3일 AI 일정의 출국일을 늦춰 6일로 늘렸다
    trip = create_trip(client)
    itinerary = trip["trip"]["itinerary"]
    longer = {**itinerary, "days": [*itinerary["days"], *empty_days(6)[3:]]}
    trip = save(client, trip, longer, departure_date="2027-01-20").json()

    # 여행과 내 여행 목록이 그대로 열리고 시간표도 만들 수 있다. 모든 날의 AI 동선만 직접 일정과 똑같이 만들 수 없다
    trip = restore(client, trip["trip"]["id"])
    assert len(trip["trip_days"]) == 6
    assert client.get("/api/v2/trips", params={"limit": 6}).json()["total"] == 1
    assert rejected_detail(make_routes(client, trip)) == "AI 동선은 최대 5일까지인데 지금 일정은 6일이에요."
    assert make_schedule(client, trip).status_code == 202
    assert restore(client, trip["trip"]["id"])["trip"]["stage"] == "schedule"
