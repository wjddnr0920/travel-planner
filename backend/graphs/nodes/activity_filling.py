"""B(동선 계획) 맨 앞의 빈 활동 채우기 노드.

할 활동을 비워 둔 관광지(사용자가 직접 넣은 곳)의 활동을 LLM으로 정해 일정 문서에 채운다.
관람 시간 조사가 활동 범위로 시간을 잡으므로 날짜별 계획보다 먼저 채운다.
"""

from langgraph.runtime import Runtime

from backend.graphs.context import GraphContext
from backend.graphs.state import RouteStageState
from backend.models.itinerary import ItineraryDay, VisitStop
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


def fill_day(day: ItineraryDay, activities: dict[str, str]) -> ItineraryDay:
    """활동을 정한 관광지(칸 ID별)의 활동을 채운다. AI가 동선에서 뺀 곳도 채운다."""

    def filled(stop: VisitStop) -> VisitStop:
        return stop.model_copy(update={"planned_activity": activities[stop.id]}) if stop.id in activities else stop

    return day.model_copy(update={
        "stops": [filled(stop) if isinstance(stop, VisitStop) else stop for stop in day.stops],
        "excluded": [item.model_copy(update={"place": filled(item.place)}) for item in day.excluded],
    })


# 이번에 계산하는 날의 관광지 중 활동이 빈 곳만 모아 한 번에 묻고, 빈 곳이 없으면 묻지 않는다
def fill_blank_activities_node(
    state: RouteStageState,
    runtime: Runtime[GraphContext],
) -> dict:
    itinerary = state["itinerary"]
    blanks = [
        stop
        for day in itinerary.days
        if day.day in state["days"]
        for stop in day.visits_with_excluded()
        if stop.kind == "attraction" and not stop.planned_activity
    ]
    if not blanks:
        return {}

    model = runtime.context.services.llm.create("activity_filling").with_structured_output(
        ActivityFillingResult,
        method="json_schema",
    )
    response = invoke_validated(
        model,
        build_activity_filling_prompt(blanks),
        lambda result: validate_activity_filling(result, len(blanks)),
        "빈 활동 채우기",
    )
    activities = {blanks[item.place_number - 1].id: item.planned_activity for item in response.activities}
    return {"itinerary": itinerary.model_copy(update={"days": [fill_day(day, activities) for day in itinerary.days]})}
