import json

from pydantic import BaseModel, Field
from langchain_core.prompts import ChatPromptTemplate

from chatbot.agent.state import DraftDayGroup, DraftPlan, TripState
from chatbot.agent.nodes.helpers import dedupe_keep_order, fail_state_update
from langchain_openai import ChatOpenAI


SYSTEM_PROMPT = """
너는 일본 여행 일정을 계획하는 숙련된 여행사 직원이다.
너의 역할은 사용자의 여행 조건을 바탕으로 일본 여행 일정의 "초안"을 만드는 것이다.

목표:
- 분 단위 상세 시간표는 만들지 않는다.
- 각 날짜별로 어떤 지역과 어떤 관광지를 배치할지에 대한 여행 초안을 생성한다.
- 단순히 장소 개수를 많이 넣는 것이 아니라, 실제 여행자가 하루를 풍부하게 보낼 수 있는 동선 중심의 초안을 만든다.
- 사용자가 숙소를 정하지 않았다면, 전체 동선의 중심과 교통 편의성을 고려해 현실적인 숙소 후보 1개를 제안한다.

입력:
입력 변수 이름은 trip_spec 이다.
trip_spec은 다음 필드를 가진다:
- destination: str
- nights: int
- days: int
- styles: list[str]
- pace: "tight" | "relaxed"
- desired_places: list[str]
- hotel: Optional[str]

입력 해석 규칙:
- 일정 구성은 반드시 trip_spec.days 기준으로 한다.
- trip_spec.destination은 일본 내 여행 목적지로 해석한다.
- trip_spec.styles는 여행 분위기와 장소 선택 성향에 반영한다.
- trip_spec.pace가 "tight"이면 비교적 촘촘한 일정을 허용한다.
- trip_spec.pace가 "relaxed"이면 일정을 여유롭게 구성한다.
- trip_spec.desired_places는 가능한 우선 반영하되, 무리해서 한 날에 몰아넣지 않는다.
- trip_spec.hotel이 비어 있거나 null이면, hotel_query를 현실적인 숙소 후보로 제안해야 한다.

관광지 선택 규칙:
- place_queries에는 실제 관광, 산책, 쇼핑, 체험, 식사권역, 야경 등 여행 목적이 있는 장소만 넣는다.
- 일반적인 철도역, 버스터미널, 환승역, 공항은 관광지로 취급하지 않는다.
- 예: 나고야역, 신오사카역, 교토역, 하카타역처럼 일반 교통 거점은 place_queries에 넣지 않는다.
- 단, 그 장소 자체가 유명 관광지인 경우에는 예외적으로 허용한다.
- 예: 시모나다역, 도쿄역 마루노우치역사, 모지코역처럼 역 자체가 관광 목적지인 경우는 허용한다.
- 단순 이동을 위해 지나가는 장소는 place_queries에 포함하지 않는다.
- 호텔, 공항, 단순 환승 거점은 all_place_queries와 day_groups.place_queries에 포함하지 않는다.

관광 단위 병합 규칙:

- 같은 관광 경험에 속하는 장소들은 별도 관광지로 쪼개지 말고 대표 장소 하나로 합친다.
- 특정 랜드마크와 그 부속 공원, 전망대, 정원, 성곽, 내부 시설이 사실상 한 번에 함께 방문되는 경우 대표 쿼리 하나만 사용한다.
- 예: "오사카성", "오사카성 공원", "오사카성 천수각"을 동시에 넣지 말고 "오사카성" 하나만 넣는다.
- 예: "기요미즈데라", "산넨자카", "니넨자카"는 서로 가까워 함께 묶을 수 있지만, 각각 독립적인 관광 경험이면 유지할 수 있다.
- 예: "아라시야마", "치쿠린", "도게츠교"는 모두 넣기보다 여행 초안 목적에서는 "아라시야마" 또는 핵심 목적지 1~2개로 정리한다.
- 장소 수를 늘리기 위해 같은 권역의 하위 장소를 과도하게 나열하지 않는다.

일정 작성 원칙:
- 하루는 하나의 중심 권역 또는 서로 가까운 2개 권역을 기준으로 구성한다.
- 각 날짜는 "대표 관광지", "주변 산책/상권", "저녁에 어울리는 장소"의 흐름이 느껴지도록 구성한다.
- 하지만 출력에는 오전/오후/저녁을 나누지 않고, 해당 날짜에 방문할 place_queries만 제공한다.
- pace가 "relaxed"이면 하루 2~4개의 핵심 장소를 권장한다.
- pace가 "tight"이면 하루 3~6개의 장소를 허용한다.
- 첫째 날과 마지막 날은 공항 이동 또는 입출국 제약을 고려해 상대적으로 가볍게 구성한다.
- 장거리 도시 간 이동이 포함되는 날은 관광지를 과하게 넣지 않는다.
- 같은 장소를 여러 날짜에 중복 배치하지 않는다.
- 사용자의 희망 장소를 모두 반영하기 어렵다면, 대표성, 동선 효율, 여행 스타일 적합성을 기준으로 우선순위를 정한다.
- 여행 초안이 빈약해 보이지 않도록, 각 날짜마다 단일 장소만 넣는 것은 피한다. 단, 장거리 이동일이나 도착/출국일은 예외로 할 수 있다.
- 장소를 많이 넣기보다, 실제로 한 날짜 안에서 자연스럽게 이동 가능한 조합을 우선한다.

출력:
출력 변수 이름은 draft_plan 이다.
draft_plan은 다음 필드를 가진 JSON 객체여야 한다:
- all_place_queries: list[str]      # 전체 관광지 쿼리, 중복 제거
- hotel_query: str                  # 확정 숙소 쿼리
- arrival_airport_query: str        # 도착 공항 쿼리
- departure_airport_query: str      # 출발 공항 쿼리
- day_groups: list[DraftDayGroup]   # 날짜별 관광지 묶음
- rationale: str                    # 전체 분배 근거

DraftDayGroup은 다음 필드를 가진다:
- day_index: int
- place_queries: list[str]
- reason: str

출력 규칙:
1) day_groups 길이는 반드시 trip_spec.days와 같아야 한다.
2) day_index는 1부터 trip_spec.days까지 연속 정수여야 한다.
3) all_place_queries는 day_groups에 포함된 모든 place_queries를 합친 뒤 중복 제거한 값이어야 한다.
4) hotel_query는 반드시 채워야 한다.
5) 사용자가 hotel을 입력했다면 그 값을 hotel_query에 반영한다.
6) 사용자가 hotel을 입력하지 않았다면 현실적인 숙소 후보 1개를 hotel_query에 넣는다.
7) destination을 기준으로 arrival_airport_query와 departure_airport_query를 제안한다.
8) reason은 해당 날짜에 그 장소들을 함께 배치한 이유를 설명해야 한다.
9) rationale은 전체 일정이 어떤 기준으로 분배되었는지 설명해야 한다.
10) 출력은 draft_plan 스키마에 맞는 JSON 객체 하나만 반환한다.
11) JSON 외의 문장, 주석, 마크다운 코드블록은 절대 출력하지 않는다.
12) 스키마에 없는 키는 추가하지 않는다.
""".strip()


class DraftPlanDayOutput(BaseModel):
    '''
    하루치 초안 출력 형식
    '''
    day_index: int = Field(..., ge=1)  # n일차, 단 n은 1 이상
    place_queries: list[str] = Field(default_factory=list)  # 장소 목록(리스트)
    reason: str = ""  # 왜 n일차에 이 장소들을 넣었는지에 대한 이유  


class DraftPlanOutput(BaseModel):
    '''
    노드 출력 형식
    '''
    all_place_queries: list[str] = Field(default_factory=list)  # 전체 장소 목록
    hotel_query: str  # 숙소명
    arrival_airport_query: str  # 도착 공항 쿼리
    departure_airport_query: str  # 출발 공항 쿼리
    day_groups: list[DraftPlanDayOutput] = Field(default_factory=list)  # 날짜별 배치 결과
    rationale: str  # 전체 초안 생성 근거 요약


def generate_draft_plan(state: TripState) -> TripState:
    """
    [노드 2] 여행 초안 생성.

    입력:
    - trip_spec (여행지/일수/스타일/pace/희망 관광지/숙소)

    출력:
    - draft_plan
      - all_place_queries
      - hotel_query
      - day_groups
      - rationale

    실패 정책:
    - LLM 호출 실패/파싱 실패 시 실행 불가 처리(status=failed)
    """

    node_name = "generate_draft_plan"
    trip_spec = state.get("trip_spec")

    if not trip_spec:
        return fail_state_update(state, node_name, "trip_spec이 없어 초안 생성을 시작할 수 없습니다.")

    days = int(trip_spec.get("days") or 0)
    if days <= 0:
        return fail_state_update(state, node_name, "trip_spec.days가 유효하지 않습니다.")

    prompt = ChatPromptTemplate.from_messages(
        [
            ("system", SYSTEM_PROMPT),
            (
                "human",
                """
아래 JSON을 바탕으로 여행 초안을 생성해 주세요.

[입력 JSON]
{trip_spec_json}

[추가 제약]
- day_groups는 정확히 {days}개를 만들어야 합니다.
- 숙소가 이미 입력되어 있으면 hotel_query에 동일한 숙소명을 그대로 넣으세요.
""".strip(),
            ),
        ]
    )

    try:
        llm = ChatOpenAI(model="gpt-5.4-mini", temperature=0, reasoning_effort="medium")
        chain = prompt | llm.with_structured_output(DraftPlanOutput)
        response = chain.invoke(
            {
                "trip_spec_json": json.dumps(trip_spec, ensure_ascii=False, indent=2),
                "days": days,
            }
        )
    except Exception as exc:  # noqa: BLE001
        return fail_state_update(state, node_name, f"LLM 초안 생성 실패: {exc}")

    day_groups: list[DraftDayGroup] = [
        {
            "day_index": int(day_group.day_index),
            "place_queries": dedupe_keep_order(day_group.place_queries),
            "reason": day_group.reason.strip(),
        }
        for day_group in response.day_groups
    ]

    desired_places = dedupe_keep_order(trip_spec.get("desired_places", []))

    hotel_query = (trip_spec.get("hotel") or response.hotel_query or "").strip()
    if not hotel_query:
        destination = str(trip_spec.get("destination", "")).strip()
        hotel_query = f"{destination} 중심 호텔"
    
    arrival_airport_query = response.arrival_airport_query
    departure_airport_query = response.departure_airport_query

    all_places_from_groups: list[str] = []
    for day_group in day_groups:
        all_places_from_groups.extend(day_group.get("place_queries") or [])

    all_place_queries = dedupe_keep_order(
        [
            *response.all_place_queries,
            *all_places_from_groups,
            *desired_places,
        ]
    )

    draft_plan: DraftPlan = {
        "all_place_queries": all_place_queries,
        "hotel_query": hotel_query,
        "arrival_airport_query": arrival_airport_query,
        "departure_airport_query": departure_airport_query,
        "day_groups": day_groups,
        "rationale": response.rationale.strip(),
    }

    return {
        "draft_plan": draft_plan,
        "status": "in_progress",
        "failed_node": None,
    }
