"""B(동선 계획) 맨 앞의 빈 활동 채우기 노드.

활동을 비워 둔 관광지(직접 일정, AI 계획의 장소 확인에서 직접 추가한 곳)의 활동을 LLM으로 정한다.
관람 시간 조사가 활동 범위로 시간을 잡으므로 날짜별 계획보다 먼저 채운다.
"""

from langgraph.runtime import Runtime

from backend.graphs.context import GraphContext
from backend.graphs.state import RouteStageState
from backend.models.llm_outputs import ActivityFillingResult
from backend.prompts.activity_filling import build_activity_filling_prompt
from backend.services.llm import invoke_validated


def validate_activity_filling(response: ActivityFillingResult, place_count: int) -> list[str]:
    """관광지 번호마다 활동이 정확히 하나씩 있는지 확인한다."""
    numbers = [activity.place_number for activity in response.activities]
    expected = set(range(1, place_count + 1))
    errors: list[str] = []

    missing = sorted(expected - set(numbers))
    if missing:
        errors.append(f"활동이 없는 관광지 번호: {missing}")

    unknown = sorted(set(numbers) - expected)
    if unknown:
        errors.append(f"목록에 없는 관광지 번호: {unknown}")

    duplicated = sorted({number for number in numbers if numbers.count(number) > 1})
    if duplicated:
        errors.append(f"활동을 두 번 이상 쓴 관광지 번호: {duplicated}")

    return errors


# 이번에 계산하는 날의 관광지 중 활동이 빈 곳만 모아 한 번에 묻고, 빈 곳이 없으면 묻지 않는다.
# 다른 날의 장소를 바꾸면 그날도 장소가 바뀐 날로 보이므로 계산하는 날만 채운다
def fill_blank_activities_node(
    state: RouteStageState,
    runtime: Runtime[GraphContext],
) -> dict:
    days = set(state["days"])
    day_places = state["day_places"]

    # 빈 활동이 있는 관광지의 위치(일차 목록 순서, 그날 장소 순서)
    blanks = [
        (day_index, place_index)
        for day_index, day in enumerate(day_places)
        if day.day in days
        for place_index, place in enumerate(day.places)
        if place.kind == "attraction" and not place.planned_activity
    ]
    if not blanks:
        return {}

    model = runtime.context.services.llm.create("activity_filling").with_structured_output(
        ActivityFillingResult,
        method="json_schema",
    )
    response = invoke_validated(
        model,
        build_activity_filling_prompt([day_places[day_index].places[place_index] for day_index, place_index in blanks]),
        lambda result: validate_activity_filling(result, len(blanks)),
        "빈 활동 채우기",
    )
    activities = {activity.place_number: activity.planned_activity for activity in response.activities}

    filled_days = [day.model_copy(update={"places": list(day.places)}) for day in day_places]
    for number, (day_index, place_index) in enumerate(blanks, start=1):
        places = filled_days[day_index].places
        places[place_index] = places[place_index].model_copy(update={"planned_activity": activities[number]})

    return {"day_places": filled_days}
