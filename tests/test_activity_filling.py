"""B(동선 계획) 맨 앞의 빈 활동 채우기 노드."""

from types import SimpleNamespace

from backend.graphs.context import GraphContext
from backend.graphs.nodes.activity_filling import fill_blank_activities_node, validate_activity_filling
from backend.models.llm_outputs import ActivityFillingResult
from backend.models.places import DayPlaces, TripPlace
from tests.fakes import BASE_LAT, BASE_LNG, FakeLlm, activity_filling_response, build_fake_services


def trip_place(place_id: str, kind: str = "attraction", activity: str = "") -> TripPlace:
    return TripPlace(
        place_id=place_id, place_name=f"장소 {place_id}", latitude=BASE_LAT, longitude=BASE_LNG,
        address=f"주소 {place_id}", kind=kind, planned_activity=activity,
    )


def route_state(days: list[int]) -> dict:
    # 1일차: 빈 관광지·활동 있는 관광지·식당, 2일차: 빈 관광지
    return {
        "days": days,
        "day_places": [
            DayPlaces(day=1, places=[trip_place("a"), trip_place("b", activity="야경 감상"), trip_place("r", kind="restaurant")]),
            DayPlaces(day=2, places=[trip_place("c")]),
        ],
    }


def activities(update: dict) -> list[list[str]]:
    return [[place.planned_activity for place in day.places] for day in update["day_places"]]


def test_fills_only_blank_attractions_of_run_days(runtime, services):
    update = fill_blank_activities_node(route_state([1]), runtime)

    # 계산하는 1일차의 빈 관광지만 묻고 채운다. 활동이 있는 관광지·식당과 2일차는 그대로다
    assert activities(update) == [["테스트 활동 1", "야경 감상", "식사"], [""]]
    [prompt] = services.llm.prompts["activity_filling"]
    assert "관광지명: 장소 a\n주소: 주소 a" in prompt
    assert "장소 b" not in prompt and "장소 c" not in prompt


def test_fills_blanks_of_every_run_day_in_one_request(runtime, services):
    update = fill_blank_activities_node(route_state([1, 2]), runtime)

    assert activities(update) == [["테스트 활동 1", "야경 감상", "식사"], ["테스트 활동 2"]]
    assert len(services.llm.prompts["activity_filling"]) == 1


def test_skips_llm_without_blank_attractions(runtime, services):
    assert fill_blank_activities_node(route_state([]), runtime) == {}
    assert services.llm.prompts["activity_filling"] == []


def test_retries_when_activity_is_missing():
    # 첫 응답은 2번 관광지를 빠뜨리고, 오류를 붙여 다시 물으면 모두 쓴다
    def missing_second(prompt: str) -> dict:
        response = activity_filling_response(prompt)
        if "[이전 응답의 오류]" not in prompt:
            response["activities"] = response["activities"][:1]
        return response

    llm = FakeLlm({"activity_filling": missing_second})
    runtime = SimpleNamespace(context=GraphContext(services=build_fake_services(llm=llm)))

    update = fill_blank_activities_node(route_state([1, 2]), runtime)

    assert activities(update) == [["테스트 활동 1", "야경 감상", "식사"], ["테스트 활동 2"]]
    assert "활동이 없는 관광지 번호: [2]" in llm.prompts["activity_filling"][1]


def test_validation_lists_missing_unknown_and_duplicated_numbers():
    response = ActivityFillingResult.model_validate({"activities": [
        {"place_number": 1, "planned_activity": "산책해요."},
        {"place_number": 1, "planned_activity": "사진을 찍어요."},
        {"place_number": 4, "planned_activity": "전시를 관람해요."},
    ]})

    assert validate_activity_filling(response, 3) == [
        "활동이 없는 관광지 번호: [2, 3]",
        "목록에 없는 관광지 번호: [4]",
        "활동을 두 번 이상 쓴 관광지 번호: [1]",
    ]
