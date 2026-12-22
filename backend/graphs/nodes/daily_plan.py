"""B(동선 계획) 단계의 날짜별 계획 노드.

관람 시간 · 영업시간 · 주변 음식점 후보를 병렬로 모은 뒤 관광지 정보로 합치고,
LLM으로 관광 순서와 점심·저녁 위치(검색 기준 장소, 예상 시각)를 정한다. 실제 식당은 이후 여행 전체 배정에서 고른다.
고정 식사(사용자가 고른 식당)는 고른 끼니에 두고 시각과 위치만 정하며, 배정에서 그 식당으로 둔다.
"""

from collections import Counter
from datetime import date, time

from langgraph.runtime import Runtime

from backend.graphs.context import GraphContext
from backend.graphs.state import DailyPlanState
from backend.models.llm_outputs import FixedRouteOrderResponse, RouteOrderResponse
from backend.models.routes import (
    DailyRouteInput,
    ExcludedPlace,
    MealPlan,
    PlaceStayTime,
    PlaceVisitDetails,
    RestaurantCandidate,
    RestaurantDetails,
    RouteOptimizationResult,
    RoutePlace,
    meal_neighbors,
)
from backend.prompts.route_optimization import (
    build_fixed_meals_section,
    build_route_optimization_prompt,
    build_stop_block,
)
from backend.prompts.stay_time import build_stay_time_prompt
from backend.repositories.restaurants import RestaurantRepository
from backend.rules import (
    MEAL_MINUTES,
    MEAL_RESTAURANT_RADII_M,
    MEAL_SLOT_INTERVAL_MINUTES,
    MEAL_START_WINDOWS,
    RESTAURANT_RADII_M,
    TIME_BLOCK_MINUTES,
)
from backend.services.llm import invoke_validated
from backend.services.opening_hours import google_opening_intervals
from backend.services.place_opening_hours import PlaceOpeningHoursService
from backend.services.restaurant_candidates import judge_meal_fit, load_restaurant_details
from backend.services.transit import straight_distance_km

MEAL_LABELS = {"lunch": "점심", "dinner": "저녁"}


# 관람 시간 조사: 관광지별 계획 활동과 여행 페이스를 기준으로 LLM·Google 검색으로 조사한다.
# 관광지마다 한 번씩 동시에 묻고, 결과를 10분 단위로 올린다.
# 머무는 시간을 이미 정한 곳(직접 고쳤거나 전에 조사한 곳)은 묻지 않고 그 시간을 쓴다.
def collect_stay_times_node(
    state: DailyPlanState,
    runtime: Runtime[GraphContext],
) -> dict:
    daily_input = state["daily_input"]

    stay_times: dict[str, PlaceStayTime] = {
        place.place_id: PlaceStayTime(stay_minutes=place.stay_minutes, stay_reason="이미 정한 시간")
        for place in daily_input.stops
        if place.stay_minutes is not None
    }
    unknown_places = [place for place in daily_input.stops if place.stay_minutes is None]
    if not unknown_places:
        return {"stay_times": stay_times}

    prompts = [
        build_stay_time_prompt(place, daily_input.pace)
        for place in unknown_places
    ]

    # 입력 순서대로 결과 반환
    results = runtime.context.services.stay_time.research(prompts)

    for place, result in zip(unknown_places, results, strict=True):
        stay_minutes = (
            (result.minutes + TIME_BLOCK_MINUTES - 1)
            // TIME_BLOCK_MINUTES
            * TIME_BLOCK_MINUTES
        )

        stay_times[place.place_id] = PlaceStayTime(
            stay_minutes=stay_minutes,
            stay_reason=result.reason,
        )

    return {"stay_times": stay_times}


# 요일별 영업시간 설명에서 여행 날짜의 요일과 일치하는 문자열을 고른다. 확인할 수 없으면 None
def select_opening_hours_for_date(
    weekday_descriptions: list[str] | None,
    travel_date: date,
) -> str | None:
    if not weekday_descriptions:
        return None

    # Python weekday(): 월요일=0, ..., 일요일=6
    weekdays = (
        "월요일",
        "화요일",
        "수요일",
        "목요일",
        "금요일",
        "토요일",
        "일요일",
    )
    target_weekday = weekdays[travel_date.weekday()]

    for description in weekday_descriptions:
        # 예: "토요일: 오전 9:00 ~ 오후 6:00"
        label = description.split(":", 1)[0].strip()

        if label == target_weekday:
            return description

    return None


# 들를 곳의 영업시간: DB에 있는 카페·바는 DB에서 읽고, 나머지는 모든 여행이 함께 쓰는 영업시간 표에서 읽는다
# (표에 없으면 Google에서 조회한다). 여행 날짜의 영업시간을 적은 글을 저장하고,
# 조회하지 못한 곳이 있으면 오류를 내 그날 동선만 실패로 남긴다.
def collect_opening_hours_node(
    state: DailyPlanState,
    runtime: Runtime[GraphContext],
) -> dict:
    daily_input = state["daily_input"]
    restaurants = runtime.context.services.restaurants

    db_details = load_restaurant_details(
        restaurants,
        restaurants.fetch_restaurants([place.restaurant_id for place in daily_input.stops if place.restaurant_id]),
        daily_input.travel_date,
    )
    google_hours = runtime.context.services.place_opening_hours.look_up(
        [place.place_id for place in daily_input.stops if place.restaurant_id is None]
    )
    opening_texts: dict[str, str | None] = {}

    for place in daily_input.stops:
        if place.restaurant_id is not None:
            details = db_details.get(place.restaurant_id)
            known = details is not None and details.opening_intervals is not None
            opening_texts[place.place_id] = format_opening_intervals(details.opening_intervals) if known else None
            continue

        regular_hours = google_hours[place.place_id]
        if regular_hours is None:
            raise RuntimeError(f"영업시간을 조회하지 못했습니다: {place.place_name}")

        opening_texts[place.place_id] = select_opening_hours_for_date(
            regular_hours.get("weekdayDescriptions"),
            daily_input.travel_date,
        )

    return {"opening_texts": opening_texts}


# 주변 음식점 후보 수집: 출발지·관광지·도착지 좌표로 자동 배정이 넓혀 찾는 가장 큰 반경(3,000m) 안의 식사 후보를
# 조회하고, 여행 날짜 요일과 전날 요일의 영업 구간을 한 번에 읽어 변환한다(후보 조회 API와 같은 함수).
# 장소별 후보 관계는 restaurant_candidates, 음식점별 공통 정보는 restaurant_details에 저장한다.
# LLM에 주는 음식점 수는 이 중 RESTAURANT_RADII_M(1,000m까지) 안에서만 센다.
# 고정 식사의 식당도 그날 영업 구간과 함께 읽어 fixed_restaurants(Google Place ID별)에 저장한다.
def collect_restaurant_candidates_node(
    state: DailyPlanState,
    runtime: Runtime[GraphContext],
) -> dict:
    daily_input = state["daily_input"]
    services = runtime.context.services
    restaurants = services.restaurants

    search_radius_m = max(MEAL_RESTAURANT_RADII_M)

    # 동일한 출발지·도착지 등의 중복 검색 방지
    places_by_id = {
        place.place_id: place
        for place in [
            daily_input.start,
            *daily_input.stops,
            daily_input.end,
        ]
    }

    # 1. 장소별 반경 내 음식점 전체 조회
    rows_by_place = {
        place_id: restaurants.find_restaurants_within_radius(
            place.latitude,
            place.longitude,
            search_radius_m,
            "meal",
        )
        for place_id, place in places_by_id.items()
    }

    # 2. 음식점별 상세와 여행 날짜의 분 단위 영업 구간
    details_by_id = load_restaurant_details(
        restaurants,
        [row for rows in rows_by_place.values() for row in rows],
        daily_input.travel_date,
    )

    return {
        "restaurant_candidates": {
            place_id: [
                RestaurantCandidate(
                    restaurant_id=str(row["restaurant_id"]),
                    distance_m=row["distance_m"],
                )
                for row in rows
            ]
            for place_id, rows in rows_by_place.items()
        },
        "restaurant_details": details_by_id,
        "fixed_restaurants": load_fixed_restaurants(restaurants, services.place_opening_hours, daily_input),
    }


def load_fixed_restaurants(
    restaurants: RestaurantRepository,
    place_opening_hours: PlaceOpeningHoursService,
    daily_input: DailyRouteInput,
) -> dict[str, RestaurantDetails]:
    """고정 식사의 식당 상세(Google Place ID별). DB 음식점은 그날 영업 구간을 채우고, 지도·검색으로 고른 식당은
    시간표를 만들며 조회해 둔 영업시간이 있으면 그것으로 채운다. 그 밖(DB에서 더는 찾을 수 없는 식당 포함)은 영업시간을 모른다."""
    fixed_meals = daily_input.fixed_meals
    if not fixed_meals:
        return {}

    db_details = load_restaurant_details(
        restaurants,
        restaurants.fetch_restaurants([meal.restaurant_id for meal in fixed_meals if meal.restaurant_id]),
        daily_input.travel_date,
    )
    google_hours = place_opening_hours.stored([meal.place.place_id for meal in fixed_meals])
    fixed_restaurants: dict[str, RestaurantDetails] = {}
    for meal in fixed_meals:
        found = db_details.get(meal.restaurant_id) if meal.restaurant_id else None
        fixed_restaurants[meal.place.place_id] = found or RestaurantDetails(
            restaurant_id=meal.restaurant_id,
            google_place_id=meal.place.place_id,
            name=meal.place.place_name,
            category=meal.category,
            latitude=meal.place.latitude,
            longitude=meal.place.longitude,
            address=meal.place.address,
            opening_intervals=google_opening_intervals(
                google_hours.get(meal.place.place_id, {}), daily_input.travel_date,
            ),
        )
    return fixed_restaurants


# 관광지 정보 합치기: 병렬로 모은 관람 시간과 영업시간을 관광지별 PlaceVisitDetails로 합친다.
def merge_place_details_node(state: DailyPlanState) -> dict:
    return {
        "place_details": {
            place_id: PlaceVisitDetails(**stay_time.model_dump(), opening_hours=state["opening_texts"][place_id])
            for place_id, stay_time in state["stay_times"].items()
        }
    }


# 장소별 주변 음식점 수를 LLM에 전달할 텍스트로 구성한다. 음식점 상세 목록은 전달하지 않는다.
# 반경마다 음식점 수와 영업시간 확인·미확인 수, 식사 시작 시각별로 식사가 끝날 때까지 연속 영업하는 음식점 수를 센다.
# 영업시간 미확인 음식점은 시각별 개수에서 제외한다.
def format_minutes(value: int) -> str:
    return f"{value // 60:02d}:{value % 60:02d}"


def get_meal_slot_minutes(meal_type: str) -> list[int]:
    window_start, window_end = MEAL_START_WINDOWS[meal_type]
    start = window_start.hour * 60 + window_start.minute
    end = window_end.hour * 60 + window_end.minute

    # 시간대 양 끝을 포함하는 집계 시각
    return list(range(start, end + 1, MEAL_SLOT_INTERVAL_MINUTES))


def build_restaurant_context(
    state: DailyPlanState,
    place_by_number: dict[int, RoutePlace],
    meal_minutes: int,
    meal_types: list[str],
) -> str:
    slots_by_meal = {
        meal_type: get_meal_slot_minutes(meal_type)
        for meal_type in meal_types
    }

    blocks = []

    for number, place in place_by_number.items():
        lines = [
            f"기준 장소 번호: {number}",
            f"기준 장소명: {place.place_name}",
        ]

        candidates = state["restaurant_candidates"][place.place_id]

        for radius in RESTAURANT_RADII_M:
            in_radius = [
                state["restaurant_details"][candidate.restaurant_id]
                for candidate in candidates
                if candidate.distance_m <= radius
            ]
            known = [
                details for details in in_radius
                if details.opening_intervals is not None
            ]
            unknown_count = len(in_radius) - len(known)

            if not in_radius:
                lines.append(f"[반경 {radius:,}m] 음식점 없음")
                continue

            lines.append(
                f"[반경 {radius:,}m] 음식점 {len(in_radius)}곳 "
                f"(영업시간 확인 {len(known)}곳, 미확인 {unknown_count}곳)"
            )

            for meal_type, slots in slots_by_meal.items():
                counts = []

                for slot in slots:
                    available = sum(
                        judge_meal_fit(details.opening_intervals, slot, slot + meal_minutes) == "open"
                        for details in known
                    )
                    counts.append(f"{format_minutes(slot)} {available}곳")

                lines.append(
                    f"  {MEAL_LABELS[meal_type]} 시작 시각별 식사 가능: "
                    + " | ".join(counts)
                )

        blocks.append("\n".join(lines))

    return "\n\n".join(blocks)


# 끼니별 식사 시간(분): 여행 페이스로 정하고, 고른 식당의 식사 시간을 직접 고쳤으면 그 끼니만 그 시간을 쓴다
def meal_minutes_by_type(daily_input: DailyRouteInput) -> dict[str, int]:
    minutes = dict.fromkeys(daily_input.meals, MEAL_MINUTES[daily_input.pace])
    return minutes | {fixed.meal_type: fixed.minutes for fixed in daily_input.fixed_meals if fixed.minutes is not None}


# 동선 최적화 응답 검증: 관광지 방문·제외 누락과 중복, 식사 포함 정책, 식사 삽입 위치와 검색 기준 장소(위치의 바로 앞·뒤 장소),
# 식사 시작 허용 시간대, 일정 시작·고정 종료, 식사 순서와 겹침을 확인하고 오류를 모두 모은다.
# 재질문에 쓰도록 어긴 값과 허용 범위를 함께 적는다.
def validate_route_response(
    result: RouteOrderResponse,
    daily_input: DailyRouteInput,
    minutes_by_type: dict[str, int],
) -> list[str]:
    required_meals = daily_input.meals
    stop_count = len(daily_input.stops)
    ordered_numbers = result.ordered_stop_numbers
    errors = []

    excluded_numbers = [item.stop_number for item in result.excluded_places]
    if sorted(ordered_numbers + excluded_numbers) != list(range(1, stop_count + 1)):
        errors.append(
            "방문·제외 목록에 관광지가 누락되거나 중복 또는 유효하지 않은 번호가 "
            f"포함되었습니다(관광지 번호 1~{stop_count})."
        )

    accounted_meals = [
        meal.meal_type
        for meal in [*result.meal_plans, *result.unallocated_meals]
    ]
    if sorted(accounted_meals) != sorted(required_meals):
        required_text = ", ".join(MEAL_LABELS[meal] for meal in required_meals) or "없음"
        errors.append(
            "식사 계획·배치 불가 목록이 식사 포함 정책과 일치하지 않습니다"
            f"(포함 대상: {required_text})."
        )

    # 관광·식사가 있는 날은 일정 시작·종료가 여행 날짜 안에 있다
    day_start = daily_input.start_at.hour * 60 + daily_input.start_at.minute
    day_end = daily_input.end_by.hour * 60 + daily_input.end_by.minute

    previous_meal_end = None
    previous_visit_count = -1

    for meal in result.meal_plans:
        label = MEAL_LABELS[meal.meal_type]
        window_start, window_end = MEAL_START_WINDOWS[meal.meal_type]
        meal_start = meal.estimated_start_time.hour * 60 + meal.estimated_start_time.minute
        # 포함 대상이 아닌 끼니를 넣은 응답은 위에서 오류로 잡고, 여기서는 시간만 페이스대로 본다
        meal_end = meal_start + minutes_by_type.get(meal.meal_type, MEAL_MINUTES[daily_input.pace])

        # 삽입 위치가 범위 안일 때만 기준 장소를 본다(범위를 고친 다음 응답에서 본다)
        if not 0 <= meal.after_visit_count <= len(ordered_numbers):
            errors.append(
                f"{label}: 식사 삽입 위치({meal.after_visit_count})가 "
                f"방문 목록 범위(0~{len(ordered_numbers)})를 벗어났습니다."
            )
        else:
            before, after = meal_neighbors(ordered_numbers, meal.after_visit_count, 0, stop_count + 1)
            if meal.anchor_place_number not in (before, after):
                errors.append(
                    f"{label}: 식사 검색 기준 장소 번호({meal.anchor_place_number})는 "
                    f"식사 삽입 위치({meal.after_visit_count})의 바로 앞 장소({before}) 또는 "
                    f"바로 뒤 장소({after})만 가능합니다."
                )

        if not window_start.hour * 60 + window_start.minute <= meal_start <= window_end.hour * 60 + window_end.minute:
            errors.append(
                f"{label}: 식사 시작 시각({format_minutes(meal_start)})이 "
                f"시작 허용 시간대({window_start:%H:%M}~{window_end:%H:%M})를 벗어났습니다."
            )

        if meal_start < day_start:
            errors.append(
                f"{label}: 식사 시작 시각({format_minutes(meal_start)})이 "
                f"일정 시작({format_minutes(day_start)})보다 빠릅니다."
            )

        if daily_input.end_time_is_strict and meal_end > day_end:
            errors.append(
                f"{label}: 식사 종료 시각({format_minutes(meal_end)})이 "
                f"고정 종료 시각({format_minutes(day_end)})을 넘습니다."
            )

        if previous_meal_end is not None and meal_start < previous_meal_end:
            errors.append(
                f"{label}: 식사 시작 시각({format_minutes(meal_start)})이 "
                f"앞 식사 종료({format_minutes(previous_meal_end)})보다 빠릅니다. "
                "식사 순서가 잘못되었거나 식사 시간이 겹칩니다."
            )

        if meal.after_visit_count < previous_visit_count:
            errors.append(
                f"{label}: 식사 삽입 위치({meal.after_visit_count})가 "
                f"앞 식사의 위치({previous_visit_count})보다 앞입니다."
            )

        previous_meal_end = meal_end
        previous_visit_count = meal.after_visit_count

    return errors


# 그날 영업 구간을 지시문·검증 오류에 쓰는 글로 바꾼다(예: "11:00~15:00, 17:00~다음 날 01:00")
def format_opening_intervals(intervals: list[tuple[int, int]] | None) -> str:
    if intervals is None:
        return "미확인"
    if not intervals:
        return "그날 쉬는 날"

    def end_text(minute: int) -> str:
        return f"다음 날 {format_minutes(minute - 1440)}" if minute > 1440 else format_minutes(minute)

    return ", ".join(f"{format_minutes(start)}~{end_text(end)}" for start, end in intervals)


# 고정 식사 응답 검증: 고정 식당을 고른 끼니에 한 번씩 썼는지,
# 영업시간을 아는 식당이면 그 식사 시간에 영업하는지 확인한다(식사가 기준 장소 바로 앞·뒤인지는 공통 검증이 본다)
def validate_fixed_meals(
    result: FixedRouteOrderResponse,
    daily_input: DailyRouteInput,
    fixed_restaurants: dict[str, RestaurantDetails],
    minutes_by_type: dict[str, int],
) -> list[str]:
    fixed_meals = daily_input.fixed_meals
    errors = []

    used = Counter((meal.fixed_meal_number, meal.meal_type) for meal in result.meal_plans if meal.fixed_meal_number is not None)
    for number, fixed in enumerate(fixed_meals, start=1):
        count = used.pop((number, fixed.meal_type), 0)
        if count != 1:
            errors.append(
                f"고정 식사 {number}({fixed.place.place_name})는 {MEAL_LABELS[fixed.meal_type]}에 정확히 한 번 넣어야 합니다"
                f"(지금 {count}번)."
            )
    # 남은 것은 없는 번호이거나 다른 끼니에 적은 번호다
    for number, meal_type in sorted(used):
        if 1 <= number <= len(fixed_meals):
            fixed = fixed_meals[number - 1]
            errors.append(
                f"고정 식사 {number}({fixed.place.place_name})는 {MEAL_LABELS[fixed.meal_type]} 식당이라 "
                f"{MEAL_LABELS[meal_type]}에 넣을 수 없습니다."
            )
        else:
            errors.append(f"없는 고정 식사 번호를 썼습니다({number}). 고정 식사 번호는 1~{len(fixed_meals)}입니다.")

    for meal in result.meal_plans:
        number = meal.fixed_meal_number
        if number is None or not 1 <= number <= len(fixed_meals) or fixed_meals[number - 1].meal_type != meal.meal_type:
            continue
        fixed = fixed_meals[number - 1]
        minutes = minutes_by_type[meal.meal_type]

        intervals = fixed_restaurants[fixed.place.place_id].opening_intervals
        start = meal.estimated_start_time.hour * 60 + meal.estimated_start_time.minute
        if judge_meal_fit(intervals, start, start + minutes) == "closed":
            errors.append(
                f"{MEAL_LABELS[meal.meal_type]}: 고정 식사 {number}({fixed.place.place_name})는 {format_minutes(start)}부터 "
                f"{minutes}분 동안 영업하지 않습니다(그날 영업시간: {format_opening_intervals(intervals)})."
            )

    return errors


# 동선 최적화: 하루 입력, 관광지 정보, 장소별 주변 음식점 수로 관광 순서와 점심·저녁 삽입 위치,
# 검색 기준 장소, 예상 시각을 정한다. 응답이 검증에 실패하면 오류를 붙여 다시 묻고,
# 통과한 응답의 번호를 Place ID로 바꿔 optimized_route를 반환한다.
# 고정 식사가 있는 날만 [고정 식사] 안내와 응답 칸을 더한다.
def optimize_daily_route_node(
    state: DailyPlanState,
    runtime: Runtime[GraphContext],
) -> dict:
    daily_input = state["daily_input"]
    place_details = state.get("place_details", {})

    stop_count = len(daily_input.stops)
    end_place_number = stop_count + 1

    meal_windows = MEAL_START_WINDOWS
    lunch_start, lunch_end = meal_windows["lunch"]
    dinner_start, dinner_end = meal_windows["dinner"]

    # 1. 그날 넣을 끼니와 식사 시간
    include_lunch = "lunch" in daily_input.meals
    include_dinner = "dinner" in daily_input.meals

    meal_minutes = MEAL_MINUTES[daily_input.pace]
    minutes_by_type = meal_minutes_by_type(daily_input)

    # 2. 입력 번호와 원본 장소 연결
    place_by_number = {
        0: daily_input.start,
        **{
            number: place
            for number, place in enumerate(
                daily_input.stops,
                start=1,
            )
        },
        end_place_number: daily_input.end,
    }

    # 3. 관광지별 텍스트 구성
    stop_blocks = []

    for number, place in enumerate(daily_input.stops, start=1):
        details = place_details[place.place_id]

        stop_blocks.append(
            build_stop_block(number, place, "예" if place.requested else "아니오", details)
        )

    stops_text = "\n\n".join(stop_blocks) or "방문할 관광지 없음"

    end_rule = (
        "필수 마감: 최종 도착 장소에 반드시 종료 시각까지 도착해야 한다."
        if daily_input.end_time_is_strict
        else
        "권장 종료: 식사와 이동을 위해 필요하면 초과할 수 있다. "
        "불필요한 초과는 피하고 초과가 예상되면 reason에 설명한다."
    )

    restaurant_context = build_restaurant_context(
        state=state,
        place_by_number=place_by_number,
        meal_minutes=meal_minutes,
        meal_types=daily_input.meals,
    )

    # 4. 관광지와 식사를 함께 고려하는 프롬프트
    prompt = build_route_optimization_prompt(
        daily_input=daily_input,
        end_rule=end_rule,
        end_place_number=end_place_number,
        include_lunch=include_lunch,
        include_dinner=include_dinner,
        lunch_start=lunch_start,
        lunch_end=lunch_end,
        dinner_start=dinner_start,
        dinner_end=dinner_end,
        meal_minutes=meal_minutes,
        stops_text=stops_text,
        restaurant_context=restaurant_context,
    )

    # 고정 식사(사용자가 고른 식당): 식당마다 끼니와 좌표, 그날 영업시간을 알리고, 몇 시에 어느 장소 옆에서 먹을지는 LLM이 정한다
    fixed_meals = daily_input.fixed_meals
    if fixed_meals:
        prompt += build_fixed_meals_section(
            fixed_meals,
            [
                format_opening_intervals(state["fixed_restaurants"][fixed.place.place_id].opening_intervals)
                for fixed in fixed_meals
            ],
        )

    model = runtime.context.services.llm.create("route_optimization")
    structured_model = model.with_structured_output(
        FixedRouteOrderResponse if fixed_meals else RouteOrderResponse,
        method="json_schema",
    )

    # 5. 관광지 방문·제외와 식사 위치·시각(고정 식사가 있으면 고정 식당 사용) 검증, 실패하면 재질문
    def validate(response: RouteOrderResponse) -> list[str]:
        errors = validate_route_response(response, daily_input, minutes_by_type)
        if fixed_meals:
            errors += validate_fixed_meals(response, daily_input, state["fixed_restaurants"], minutes_by_type)
        return errors

    result = invoke_validated(structured_model, prompt, validate, "동선 최적화")

    # 6. State에는 번호 대신 실제 Place ID 저장. 고정 식사는 식사 바로 앞·뒤 장소 중 식당에서 더 가까운 곳을 기준 장소로 둔다
    meal_plans = []
    for meal in result.meal_plans:
        fixed = fixed_meals[meal.fixed_meal_number - 1] if fixed_meals and meal.fixed_meal_number is not None else None
        anchor_number = meal.anchor_place_number
        if fixed is not None:
            anchor_number = min(
                meal_neighbors(result.ordered_stop_numbers, meal.after_visit_count, 0, end_place_number),
                key=lambda number: straight_distance_km(fixed.place, place_by_number[number]),
            )
        meal_plans.append(
            MealPlan(
                meal_type=meal.meal_type,
                after_visit_count=meal.after_visit_count,
                anchor_place_id=place_by_number[anchor_number].place_id,
                # 초 단위는 버린 현지 시각
                estimated_start_time=time(
                    hour=meal.estimated_start_time.hour,
                    minute=meal.estimated_start_time.minute,
                ),
                duration_minutes=minutes_by_type[meal.meal_type],
                fixed_place_id=fixed.place.place_id if fixed is not None else None,
            )
        )

    optimized_route = RouteOptimizationResult(
        ordered_place_ids=[
            place_by_number[number].place_id
            for number in result.ordered_stop_numbers
        ],
        excluded_places=[
            ExcludedPlace(
                place_id=place_by_number[item.stop_number].place_id,
                reason=item.reason,
            )
            for item in result.excluded_places
        ],
        meal_plans=meal_plans,
        unallocated_meals=result.unallocated_meals,
        reason=result.reason,
    )

    return {"optimized_route": optimized_route}
