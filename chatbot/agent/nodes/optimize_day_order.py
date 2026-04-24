import json
from typing import Any

from pydantic import BaseModel, Field
from langchain_core.prompts import ChatPromptTemplate
from langchain_openai import ChatOpenAI

from chatbot.agent.state import DayRoute, OptimizedDayRoute, TripState
from chatbot.agent.nodes.helpers import fail_state_update
from chatbot.tools.routes_compute_route_matrix_tool import google_routes_compute_route_matrix


SYSTEM_PROMPT = """
너는 일본 여행 일정을 계획하는 숙련된 여행사 직원이다.
너의 역할은 하루 여행에서 관광지(stops)의 방문 순서만 최적화하는 것이다.

목표:
- 주어진 관광지 목록(stops)을 모두 반영하면서 방문 순서를 정한다.
- 순서는 반드시 start_point에서 출발해 end_point로 마무리되는 하루 동선을 기준으로 판단한다.
- 필요하면 장소 간 이동 시간 행렬(minutes_matrix)을 활용해 전체 이동 효율을 높이는 방향으로 방문 순서를 정한다.

입력:
입력 변수 이름은 day_input_json이다.
day_input_json은 다음 필드를 가진다.
- destination: str
- pace: "tight" | "relaxed"
- styles: list[str]
- day_index: int
- start_point: {{place_id: str, display_name: str}}
- end_point: {{place_id: str, display_name: str}}
- hotel: {{place_id: str, display_name: str}}
- stops: [{{place_id: str, display_name: str}}, ...]
- minutes_matrix: dict[str, dict[str, int | None]]

입력 해석 규칙:
- day_index는 n일차를 의미한다.
- start_point는 하루 동선의 시작 anchor이다.
- end_point는 하루 동선의 종료 anchor이다.
- hotel은 숙소 정보이다.
- stops는 반드시 모두 방문해야 하는 관광지 목록이다.
- minutes_matrix는 start_point, end_point, stops 의 이동 시간(분) 행렬이며 차량 기준이다.

동선 구성 원칙:
- 반드시 모든 stops를 정확히 한 번씩 반영한다.
- ordered_place_ids에는 stops의 place_id만 담는다.
- 순서는 start_point -> stops(네가 정한 순서) -> end_point 전체 흐름을 기준으로 최적화한다.
- minutes_matrix가 제공된 경우 이를 가장 우선적으로 참고한다.
- styles와 destination은 보조 참고 정보로만 활용한다.


출력:
출력 변수 이름은 optimized_day_route 이다.
optimized_day_route는 다음 필드를 가진 JSON 객체여야 한다.
- ordered_place_ids: list[str]
- reason: str

출력 규칙:
1) ordered_place_ids는 stops의 place_id만 포함해야 한다.
2) ordered_place_ids는 stops의 모든 place_id를 정확히 한 번씩 포함해야 한다.
3) start_point, end_point, hotel의 place_id는 ordered_place_ids에 포함하면 안 된다.
4) reason은 start_point와 end_point를 고려해 왜 그 순서를 선택했는지 간단히 설명해야 한다.
5) 출력은 optimized_day_route 스키마에 맞는 JSON 객체 하나만 반환한다.
6) JSON 외의 문장, 주석, 마크다운 코드블록은 절대 출력하지 않는다.
7) 스키마에 없는 키는 추가하지 않는다.
""".strip()


class DayOrderOutput(BaseModel):
    ordered_place_ids: list[str] = Field(default_factory=list)
    reason: str = ""


def _to_minutes_matrix(
    place_ids: list[str],
    matrix_raw: dict[str, dict[str, dict[str, Any]]],
) -> dict[str, dict[str, int | None]]:
    """
    Routes API raw matrix를 LLM 입력용 '분 단위' 행렬로 변환한다.

    LLM에게 초(second) 대신 분(minute) 단위를 주면 해석이 쉬워지고,
    프롬프트 길이도 줄어든다.
    """

    matrix_minutes: dict[str, dict[str, int | None]] = {}
    for origin_id in place_ids:
        matrix_minutes[origin_id] = {}
        for destination_id in place_ids:
            cell = (matrix_raw.get(origin_id) or {}).get(destination_id) or {}
            duration_s = cell.get("duration_s")
            if duration_s is None:
                matrix_minutes[origin_id][destination_id] = None
            else:
                matrix_minutes[origin_id][destination_id] = max(1, int(round(float(duration_s) / 60.0)))
    return matrix_minutes


def _require_display_name(place_registry: dict[str, dict[str, Any]], place_id: str) -> str:
    record = place_registry.get(place_id) or {}
    display_name = str(record.get("display_name") or "").strip()
    if not display_name:
        raise ValueError(f"display_name 누락: {place_id}")
    return display_name


def _sanitize_order(
    candidate_order: list[str],
    start_place_id: str,
    end_place_id: str,
    stop_place_ids: list[str],
    place_registry: dict[str, dict[str, Any]],
) -> tuple[list[str], list[str]]:
    """
    LLM 결과를 안전하게 보정한다.

    보정 규칙:
    - LLM은 stop들의 순서만 반환한다고 가정한다.
    - stop 후보 목록에 없는 ID는 제거
    - stop 중복 제거
    - 누락된 stop은 원래 순서대로 뒤에 보충
    - 최종 ordered_place_ids는 [start] + sanitized_stops + [end]
    - start == end 인 경우에도 시작/종료 의미를 살리기 위해 양쪽에 유지한다.

    반환:
    - ordered_ids: start/end를 포함한 전체 경로 ID 목록
    - ordered_queries: ordered_ids와 같은 순서의 query/display_name 목록
    """

    expected_stop_set = set(stop_place_ids)
    sanitized_stops: list[str] = []

    # 1) LLM이 낸 순서에서 stop만 추리고, 중복 제거
    for place_id in candidate_order:
        if place_id not in expected_stop_set:
            continue
        if place_id in sanitized_stops:
            continue
        sanitized_stops.append(place_id)

    # 2) 누락된 stop은 원래 순서대로 뒤에 보충
    for place_id in stop_place_ids:
        if place_id not in sanitized_stops:
            sanitized_stops.append(place_id)

    # 3) 최종 경로는 start -> sanitized_stops -> end
    ordered_ids = [start_place_id, *sanitized_stops, end_place_id]

    # 4) query/display_name 복원
    ordered_queries: list[str] = []
    for place_id in ordered_ids:
        ordered_queries.append(_require_display_name(place_registry, place_id))

    return ordered_ids, ordered_queries


def optimize_day_order(state: TripState) -> TripState:
    """
    [노드 5-1, fan-out worker] 단일 일자 내부 순서 최적화.

    중요:
    - fan-out으로 전달된 day_route 1건만 처리한다.
    - 반환도 해당 일자의 부분 결과만 반환한다.
      (fan-in 단계에서 reducer로 자동 병합)
    """

    node_name = "optimize_day_order"

    day_route: DayRoute = state.get("day_route") or {}
    place_registry = state.get("place_registry") or {}
    trip_spec = state.get("trip_spec") or {}

    day_index = int(day_route.get("day_index") or 0)
    hotel_place_id = str(day_route.get("hotel_place_id") or "")
    arrival_airport_place_id = str(day_route.get("arrival_airport_place_id") or "")
    departure_airport_place_id = str(day_route.get("departure_airport_place_id") or "")
    stop_place_ids = [str(place_id) for place_id in (day_route.get("stop_place_ids") or [])]
    total_days = int(trip_spec.get("days") or 0)

    if day_index <= 0 or not hotel_place_id:
        return {
            "optimization_errors": [f"{node_name}: day_route 데이터 형식이 올바르지 않습니다."],
        }

    is_first_day = day_index == 1
    is_last_day = (total_days > 0 and day_index == total_days)

    # 첫째날은 공항으로 일정 시작, 마지막날은 공항으로 일정 종료 
    start_anchor_place_id = arrival_airport_place_id if is_first_day else hotel_place_id
    end_anchor_place_id = departure_airport_place_id if is_last_day else hotel_place_id

    # 관광지가 0~1개인 날은 LLM 호출 없이 바로 확정한다.
    if len(stop_place_ids) <= 1:
        ordered_place_ids = [start_anchor_place_id, *stop_place_ids, end_anchor_place_id]

        try:
            ordered_place_queries = [
                _require_display_name(place_registry, place_id)
                for place_id in ordered_place_ids
            ]
        except ValueError as exc:
            return {
                "optimization_errors": [f"{node_name}: {exc}"],
            }

        return {
            "optimized_day_routes": [
                {
                    "day_index": day_index,
                    "ordered_place_ids": ordered_place_ids,
                    "ordered_place_queries": ordered_place_queries,
                    "reason": "관광지 수가 1개 이하라 순서 최적화가 필요하지 않아 시작점과 종료점을 포함한 경로로 확정했습니다.",
                }
            ],
            "matrix_minutes_by_day": {day_index: matrix_minutes if len(stop_place_ids) == 1 else {}},
        }

    matrix_place_ids = list(dict.fromkeys([start_anchor_place_id, *stop_place_ids, end_anchor_place_id]))
    route_points = [{"placeId": place_id} for place_id in matrix_place_ids]

    try:
        routes_output = google_routes_compute_route_matrix.invoke(
            {
                "origins": route_points,
                "destinations": route_points,
                "travel_mode": "DRIVE",  # 요구사항: drive 고정
                "routing_preference": "TRAFFIC_UNAWARE",
                "language_code": "ko-KR",
                "units": "METRIC",
            }
        )
    except Exception as exc:  # noqa: BLE001
        return {
            "optimization_errors": [f"Route Matrix tool 호출 실패(day {day_index}): {exc}"],
        }

    matrix_raw = routes_output.get("matrix") or {}
    matrix_minutes = _to_minutes_matrix(matrix_place_ids, matrix_raw)

    prompt = ChatPromptTemplate.from_messages(
        [
            ("system", SYSTEM_PROMPT),
            (
                "human",
                """
아래 입력으로 day {day_index} 관광지 순서를 정해 주세요.

[입력 JSON]
{day_input_json}

[중요]
- ordered_place_ids에는 stops의 place_id만 넣어 주세요.
- start_point와 end_point는 출력에 넣지 말고, 순서 판단의 기준으로만 사용해 주세요.
- 순서는 반드시 start_point에서 출발해 ordered_place_ids를 순서대로 방문한 뒤 end_point로 마무리되는 흐름을 기준으로 정해 주세요.
- ordered_place_ids는 stops의 모든 place_id를 정확히 한 번씩 포함해야 합니다.
""".strip(),
            ),
        ]
    )
    llm = ChatOpenAI(model="gpt-5.4-mini", temperature=0, reasoning_effort="medium")
    chain = prompt | llm.with_structured_output(DayOrderOutput)

    try:
        day_input = {
            "destination": trip_spec.get("destination"),
            "pace": trip_spec.get("pace"),
            "styles": trip_spec.get("styles", []),
            "day_index": day_index,
            "start_point": {
                "place_id": start_anchor_place_id,
                "display_name": _require_display_name(place_registry, start_anchor_place_id),
            },
            "end_point": {
                "place_id": end_anchor_place_id,
                "display_name": _require_display_name(place_registry, end_anchor_place_id),
            },
            "hotel": {
                "place_id": hotel_place_id,
                "display_name": _require_display_name(place_registry, hotel_place_id),
            },
            "stops": [
                {
                    "place_id": place_id,
                    "display_name": _require_display_name(place_registry, place_id),
                }
                for place_id in stop_place_ids
            ],
            "minutes_matrix": matrix_minutes,
        }
    except ValueError as exc:
        return {
            "optimization_errors": [f"{node_name}: {exc}"],
        }

    try:
        response = chain.invoke(
            {
                "day_index": day_index,
                "day_input_json": json.dumps(day_input, ensure_ascii=False, indent=2),
            }
        )
    except Exception as exc:  # noqa: BLE001
        return {
            "optimization_errors": [f"일자 순서 최적화 LLM 실패(day {day_index}): {exc}"],
        }

    ordered_place_ids, ordered_place_queries = _sanitize_order(
                                                candidate_order=response.ordered_place_ids,
                                                start_place_id=start_anchor_place_id,
                                                end_place_id=end_anchor_place_id,
                                                stop_place_ids=stop_place_ids,
                                                place_registry=place_registry,
                                                )

    optimized_day_route: OptimizedDayRoute = {
        "day_index": day_index,
        "ordered_place_ids": ordered_place_ids,
        "ordered_place_queries": ordered_place_queries,
        "reason": response.reason.strip() or "Route Matrix 기반으로 이동시간을 줄이는 순서를 선택했습니다.",
    }

    return {
        "optimized_day_routes": [optimized_day_route],
        "matrix_minutes_by_day": {day_index: matrix_minutes},
    }


def finalize_day_optimizations(state: TripState) -> TripState:
    """
    [노드 5-2, fan-in] 병렬 일자 최적화 결과를 검증/마무리한다.

    fan-out worker들의 부분 결과가 reducer로 합쳐진 뒤 이 노드가 1회 실행된다.
    """

    node_name = "finalize_day_optimizations"

    expected_days = sorted(
        int(day_route.get("day_index") or 0)
        for day_route in (state.get("day_routes") or [])
        if int(day_route.get("day_index") or 0) > 0
    )
    optimized_day_routes = list(state.get("optimized_day_routes") or [])
    optimization_errors = list(state.get("optimization_errors") or [])

    actual_days = sorted(
        int(day_result.get("day_index") or 0)
        for day_result in optimized_day_routes
        if int(day_result.get("day_index") or 0) > 0
    )

    # fan-in 결과가 일자 수와 일치하는지 최종 검증한다.
    if expected_days != actual_days:
        missing_days = sorted(set(expected_days) - set(actual_days))
        if missing_days:
            optimization_errors.append(
                f"일자 최적화 결과 누락: {', '.join(str(day) for day in missing_days)}일차"
            )

    if optimization_errors:
        reason = " | ".join(optimization_errors)
        return fail_state_update(state, node_name, reason)

    return {
        "optimized_day_routes": sorted(
            optimized_day_routes,
            key=lambda day_result: int(day_result.get("day_index") or 0),
        ),
        "status": "completed",
        "failed_node": None,
    }
