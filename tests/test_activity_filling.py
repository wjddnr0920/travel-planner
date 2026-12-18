"""B(동선 계획) 맨 앞의 빈 활동 채우기 노드."""

from types import SimpleNamespace

from backend.graphs.context import GraphContext
from backend.graphs.nodes.activity_filling import fill_blank_activities_node, validate_activity_filling
from backend.models.itinerary import ExcludedStop, Itinerary
from backend.models.llm_outputs import ActivityFillingResult
from tests.fakes import FakeLlm, activity_filling_response, build_fake_services, itinerary_day, meal_stop, visit_stop


def route_state(days: list[int]) -> dict:
    # 1일차: 빈 관광지·활동 있는 관광지·빈 카페·식사와 AI가 뺀 빈 관광지, 2일차: 빈 관광지
    return {
        "days": days,
        "itinerary": Itinerary(days=[
            itinerary_day(
                1, visit_stop("a"), visit_stop("b", planned_activity="야경 감상"), visit_stop("cafe", "cafe"), meal_stop("lunch"),
                excluded=[ExcludedStop(place=visit_stop("out"), reason="시간이 부족해요")],
            ),
            itinerary_day(2, visit_stop("c")),
        ]),
    }


def activities(update: dict) -> list[dict[str, str]]:
    return [
        {stop.place_id: stop.planned_activity for stop in day.visits_with_excluded()}
        for day in update["itinerary"].days
    ]


FILLED_FIRST_DAY = {"a": "테스트 활동 1", "b": "야경 감상", "cafe": "", "out": "테스트 활동 2"}


def test_fills_only_blank_attractions_of_run_days(runtime, services):
    state = route_state([1])
    update = fill_blank_activities_node(state, runtime)

    # 계산하는 1일차의 빈 관광지(AI가 뺀 곳 포함)만 묻고 채운다. 활동이 있는 관광지·카페와 2일차는 그대로다
    assert activities(update) == [FILLED_FIRST_DAY, {"c": ""}]
    [prompt] = services.llm.prompts["activity_filling"]
    assert "관광지명: a\n주소: 주소 a" in prompt
    assert "관광지명: b\n" not in prompt and "관광지명: cafe\n" not in prompt and "관광지명: c\n" not in prompt
    # 받은 일정은 바꾸지 않고 순서와 식사는 그대로다
    assert state["itinerary"].days[0].stops[0].planned_activity == ""
    assert [stop.id for stop in update["itinerary"].days[0].stops] == [stop.id for stop in state["itinerary"].days[0].stops]


def test_fills_blanks_of_every_run_day_in_one_request(runtime, services):
    update = fill_blank_activities_node(route_state([1, 2]), runtime)

    assert activities(update) == [FILLED_FIRST_DAY, {"c": "테스트 활동 3"}]
    assert len(services.llm.prompts["activity_filling"]) == 1


def test_skips_llm_without_blank_attractions(runtime, services):
    assert fill_blank_activities_node(route_state([]), runtime) == {}
    assert services.llm.prompts["activity_filling"] == []


def test_retries_when_activity_is_missing():
    # 첫 응답은 한 곳만 쓰고, 오류를 붙여 다시 물으면 모두 쓴다
    def only_first(prompt: str) -> dict:
        response = activity_filling_response(prompt)
        if "[이전 응답의 오류]" not in prompt:
            response["activities"] = response["activities"][:1]
        return response

    llm = FakeLlm({"activity_filling": only_first})
    runtime = SimpleNamespace(context=GraphContext(services=build_fake_services(llm=llm)))

    update = fill_blank_activities_node(route_state([1]), runtime)

    assert activities(update) == [FILLED_FIRST_DAY, {"c": ""}]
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
