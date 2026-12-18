"""동선 최적화 프롬프트."""

from datetime import time

from backend.models.routes import DailyRouteInput, FixedMeal, PlaceVisitDetails, RoutePlace
from backend.rules import RESTAURANT_RADII_M

MEAL_LABELS = {"lunch": "점심", "dinner": "저녁"}


def build_stop_block(
    number: int,
    place: RoutePlace,
    requested_text: str,
    details: PlaceVisitDetails,
) -> str:
    # 관광지 하나의 이름·요청 여부·도시·좌표·활동·관람 시간·영업시간
    return f"""관광지 번호: {number}
관광지명: {place.place_name}
사용자 요청 장소: {requested_text}
도시: {place.city or "미확인"}
좌표: {place.latitude}, {place.longitude}
계획된 활동: {place.planned_activity or "미확인"}
관람 시간: {details.stay_minutes}분
해당 요일 정규 영업시간: {details.opening_hours or "미확인"}"""


def build_fixed_meal_block(number: int, fixed: FixedMeal, opening_text: str) -> str:
    # 사용자가 고른 식당 하나의 번호·끼니·이름·좌표·그날 영업시간. 식사 시간을 직접 고쳤으면 그 시간도 적는다
    minutes_line = "" if fixed.minutes is None else f"\n이 식사의 소요 시간: {fixed.minutes}분"
    return f"""고정 식사 번호: {number}
끼니: {MEAL_LABELS[fixed.meal_type]}
식당명: {fixed.place.place_name}
좌표: {fixed.place.latitude}, {fixed.place.longitude}
그날 영업시간: {opening_text}{minutes_line}"""


def build_fixed_meals_section(fixed_meals: list[FixedMeal], opening_texts: list[str]) -> str:
    # 사용자가 고른 식당이 있는 날만 동선 최적화 프롬프트 끝에 붙이는 안내
    blocks = "\n\n".join(
        build_fixed_meal_block(number, fixed, opening_text)
        for number, (fixed, opening_text) in enumerate(zip(fixed_meals, opening_texts, strict=True), start=1)
    )
    minutes_rule = (
        "- 소요 시간이 따로 적힌 고정 식사는 식사 한 번의 소요 시간 대신 그 시간을 쓴다.\n"
        if any(fixed.minutes is not None for fixed in fixed_meals)
        else ""
    )
    return f"""

[고정 식사]
- 사용자가 직접 고른 식당이다. 각 식당은 적힌 끼니(점심 또는 저녁)에 정확히 한 번 넣는다.
- 그 식사의 fixed_meal_number에 고정 식사 번호를 적는다. 고정 식당이 아닌 식사는 fixed_meal_number를 null로 둔다.
- 고정 식사는 식당 좌표를 보고 식당과 가까운 장소의 바로 앞이나 바로 뒤에 넣고, anchor_place_number는 그 장소 번호로 둔다.
- 영업시간을 아는 고정 식당은 식사 시작부터 식사 소요 시간이 끝날 때까지 영업하는 시각에 넣는다.
{minutes_rule}- [음식점 수를 반영하는 규칙]은 고정 식당이 아닌 식사에만 적용한다.

{blocks}
"""


def build_route_optimization_prompt(
    daily_input: DailyRouteInput,
    end_rule: str,
    end_place_number: int,
    include_lunch: bool,
    include_dinner: bool,
    lunch_start: time,
    lunch_end: time,
    dinner_start: time,
    dinner_end: time,
    meal_minutes: int,
    stops_text: str,
    restaurant_context: str,
) -> str:
    # 관광 순서와 점심·저녁 위치를 함께 정하는 프롬프트. 뒤에 장소별 주변 음식점 수 규칙을 붙인다
    prompt = f"""
너는 일본 여행의 하루 관광 동선과 식사 위치를 계획하는 여행 계획자이다.

[역할]
- 관광지 방문 순서와 점심·저녁 위치를 함께 결정한다.
- DB에서 집계한 장소별 주변 음식점 수를 참고한다.
- 이번 단계에서는 음식점을 이용할 수 있는 식사 시각과 기준 장소를 정한다.
- 실제 방문 음식점의 최종 선택은 이후 단계에서 수행한다.

[하루 여행 정보]
여행 날짜: {daily_input.travel_date.isoformat()}
여행 페이스: {daily_input.pace}
일정 시작: {daily_input.start_at:%H:%M}
일정 종료: {daily_input.end_by:%H:%M}
종료 시각 규칙: {end_rule}
도시 계획의 권장 방문 순서(참고): {" → ".join(daily_input.city_order)}

출발 장소 번호: 0
출발 장소명: {daily_input.start.place_name}
출발 장소 좌표:
{daily_input.start.latitude}, {daily_input.start.longitude}

최종 도착 장소 번호: {end_place_number}
최종 도착 장소명: {daily_input.end.place_name}
최종 도착 장소 좌표:
{daily_input.end.latitude}, {daily_input.end.longitude}

[식사 조건]
점심 포함 대상: {"예" if include_lunch else "아니오"}
저녁 포함 대상: {"예" if include_dinner else "아니오"}
점심 시작 가능 시간: {lunch_start:%H:%M}~{lunch_end:%H:%M}, 양 끝 시각 포함
저녁 시작 가능 시간: {dinner_start:%H:%M}~{dinner_end:%H:%M}, 양 끝 시각 포함
식사 한 번의 소요 시간: {meal_minutes}분

- 포함 여부는 위 정책을 그대로 따른다.
- 포함 대상이 아닌 식사는 추가하지 않는다.
- 식사 시작 가능 시간은 식사 종료 제한이 아니다.
- 일정 시작 시각보다 먼저 식사를 시작하지 않는다.
- 식사 소요 시간에는 식당까지의 이동시간을 포함하지 않는다.
- 식사 전후 이동시간을 별도로 고려한다.
- 포함 대상 식사는 우선 배치를 시도한다.
- 관광지를 조정하거나 제외해도 배치가 불가능하면
  unallocated_meals에 해당 식사와 이유를 작성한다.

[관광지와 시간 제약]
- 일정 시작 시각보다 먼저 출발하지 않는다.
- 출발 장소와 최종 도착 장소는 고정이다.
- 공항 여유 시간은 이미 입력에 반영되어 있으므로 추가 적용하지 않는다.
- 도시 계획의 권장 방문 순서를 참고하되, 영업시간·식사 위치·출발 및 최종 도착 장소를
  고려해 더 나은 순서가 있으면 바꿀 수 있다.
- 권장 순서와 다르게 방문하면 reason에 그 이유를 작성한다.
- 도시 사이를 불필요하게 반복 왕복하지 않는다.
- 관광지의 관람 시간을 줄이지 않는다.
- 관람 시간은 계획된 활동을 반영해 이미 산정한 값이므로 활동 내용으로 다시 추정하지 않는다.
- 관람 시작과 종료가 모두 영업시간 안에 들어가도록 고려한다.
- 개장 전 도착이 예상되면 대기 시간을 고려한다.
- 계획된 활동에 야경·일몰 감상처럼 특정 시간대가 필요한 내용이 있으면
  그 시간대에 방문하도록 순서를 정한다.
- 필요한 시간대가 영업시간과 맞지 않으면 영업시간을 우선하고,
  계획된 활동을 수행할 수 없으면 제외하고 이유를 작성한다.
- 먼저 방문 순서와 식사 위치를 조정해 가능한 많은 관광지를 유지한다.
- 그래도 일정이 성립하지 않으면 관광지를 일부 제외할 수 있다.
- 사용자 요청 장소는 우선 유지한다. 관광지를 제외해야 하면 요청 장소가 아닌 관광지를 먼저 제외한다.
- 사용자 요청 장소를 제외하면 제외할 수밖에 없는 이유를 작성한다.
- 제외한 관광지는 excluded_places에 번호와 이유를 작성한다.
- 새로운 관광지를 추가하지 않는다.
- 모든 입력 관광지는 방문 목록 또는 제외 목록 중 정확히 한 곳에 포함한다.

[지리와 식사 위치]
- 장소명, 도시, 좌표를 함께 사용해 불필요한 왕복을 줄인다.
- 섬, 산 정상, 로프웨이 이용 시설 등은 식사 장소로의 접근성을 고려한다.
- 직선거리가 가깝다는 이유만으로 접근이 쉽다고 판단하지 않는다.
- 음식점이 실제로 존재하거나 영업 중이라고 확정하지 않는다.
- 실제 교통 조회 전이므로 이동시간은 추정으로 고려한다.
- 이동시간을 0분으로 가정하거나 추정치를 실제 조회 결과처럼 설명하지 않는다.
- 최종 도착 장소까지의 이동시간도 고려한다.

[이동수단과 이동시간 추정]
- 모든 장소 간 이동은 도보 또는 대중교통 이용을 전제로 한다.
- 대중교통에는 철도, 지하철, 버스, 정기 운항 페리 등을 포함하며,
  관광지 접근에 필요한 로프웨이도 고려한다.
- 자가용, 렌터카, 택시 이용을 가정하지 않는다.
- 이동시간은 탑승 시간뿐 아니라 역·정류장까지의 도보,
  대기, 환승, 하차 후 목적지까지의 도보를 포함해 추정한다.
- 장소명·도시·좌표로 접근이 특별한 장소를 판단한다:
  섬(페리), 산 정상·로프웨이·케이블카 이용 시설, 배차가 드문 교외·공항.
- 그런 장소로 들어가고 나오는 이동은 페리·로프웨이의 대기와 탑승,
  섬·산 안 도보까지 더해 도시 안 이동보다 넉넉하게 잡는다.
  나오는 이동(예: 산 정상에서 식당으로)도 같다.
- 로프웨이·페리 등은 운행 시간이 있어 늦은 오후에는 산 정상·섬 관광을 넣지 않는다.
- 여행 페이스가 '빼곡'이어도 이동시간을 줄여 잡지 않는다.
- 추정한 이동시간을 관람·식사 시간과 함께 누적하여
  예상 식사 시작 시각과 최종 도착 시각을 산정한다.
- 실제 시간표를 조회한 단계가 아니므로 특정 배차나 환승 연결을
  확정하지 않고, 대기·환승에 필요한 여유를 고려한다.
  
[영업시간 해석]
- 제공된 시간은 여행 날짜의 요일에 해당하는 정규 영업시간이다.
- 여러 영업 구간이 있으면 각각 고려한다.
- 미확인 영업시간, 특별 영업, 예외 휴무를 임의로 만들지 않는다.

[식사 위치 표현]
- after_visit_count는 최적화된 방문 목록에서 이미 방문한 관광지 수이다.
- 0이면 첫 관광지 방문 전이다.
- 방문 관광지 수와 같으면 마지막 관광지 방문 후이다.
- anchor_place_number는 음식점 검색 기준 장소 번호이다.
- 검색 기준은 식사 바로 앞 장소나 바로 뒤 장소만 가능하다.
  바로 앞 장소는 직전에 방문한 관광지(첫 관광지 방문 전이면 출발지),
  바로 뒤 장소는 다음에 방문할 관광지(마지막 관광지 방문 후이면 최종 도착지)이다.
- 제외한 관광지는 검색 기준으로 사용하지 않는다.
- 식사 위치와 검색 기준 장소는 함께 정한다.
  특정 장소 근처에서 식사하려면 식사를 그 장소의 바로 앞이나 바로 뒤에 넣는다.
- 예: 방문 순서가 [1, 2, 3]일 때 after_visit_count=1,
  anchor_place_number=1은 관광지 1 방문 후 그 근처에서 식사한다는 의미이다.
- 같은 위치에서 anchor_place_number=2이면
  관광지 2 근처로 이동해 식사한 뒤 관광지 2를 방문한다는 의미이다.
- 같은 위치에서 anchor_place_number=3은 사용할 수 없다.
  관광지 3 근처에서 식사하려면 after_visit_count를 2나 3으로 정한다.

[출력]
- ordered_stop_numbers에는 방문할 관광지 번호만 순서대로 작성한다.
- 출발지와 최종 도착지 번호는 방문 목록에 넣지 않는다.
- meal_plans는 실제 식사 순서대로 작성한다.
- estimated_start_time은 일본 현지 시각이다.
- 포함 대상 식사는 meal_plans 또는 unallocated_meals에 정확히 한 번 포함한다.
- 각 식사의 종료 이후에 다음 식사가 시작되어야 한다.
- 관광지가 없어도 필요한 식사를 출발지나 최종 도착지 기준으로 계획할 수 있다.
- reason에는 방문 순서와 식사 위치를 정한 이유를 항상 작성한다.
  권장 순서를 그대로 따른 경우에도 비워 두지 않는다.
- reason과 제외·배치 불가 사유는 한국어로 작성한다.
- 제외·배치 불가 사유는 화면에 그대로 보여 주므로 해요체 한 줄로 짧게 쓴다(예: 공항 가는 시간이 부족해요, 그날 쉬는 날이에요).
- 실제 음식점과 이동시간이 미확정이므로 실행 가능성을 확정하지 않는다.

[방문할 관광지]
{stops_text}
"""
    prompt += f"""

[장소별 주변 음식점 수]
{restaurant_context}

[음식점 수를 반영하는 규칙]
- 시각별 개수는 영업시간이 확인된 음식점 중, 해당 시각에 식사를 시작해
  식사 소요 시간이 끝날 때까지 연속해서 영업하는 음식점 수이다.
- 영업시간 미확인 음식점은 개수에 포함하지 않았으며,
  식사 가능한 음식점으로 취급하지 않는다.
- 반경 {max(RESTAURANT_RADII_M):,}m 개수는 더 작은 반경의 음식점을 포함한다.
- 실제 음식점은 이후 단계에서 기준 장소 반경 {max(RESTAURANT_RADII_M):,}m 이내에서 선택한다.
- 작은 반경의 개수가 많을수록 기준 장소 가까이에서 식사할 가능성이 높다.
- 식사 기준 장소는 식사 바로 앞·뒤 장소 중 예상 식사 시작 시각에
  반경 {max(RESTAURANT_RADII_M):,}m 개수가 1곳 이상인 장소로 정한다.
- 표시된 시각 사이의 시각을 고를 때는 앞뒤 표시 시각의 개수가
  모두 1곳 이상인 경우로 한다.
- 음식점 거리는 직선거리 기준이며 실제 도보 거리가 아니다.
- 음식점까지의 이동 및 다음 장소로의 이동시간을 별도로 고려한다.
- 개수가 0인 시각과 장소는 피하고, 식사 시각, 삽입 위치,
  기준 장소 또는 관광지 순서를 조정한다.
- 모든 장소와 시각의 개수가 0이어도 식사는 시간 기준으로 배치한다.
  이 식사는 추천 식당 없이 식사 시간만 일정에 남는다.
- 정규 영업시간 기준의 계획이며 실제 날짜의 영업을 확정하지 않는다.
"""
    return prompt
