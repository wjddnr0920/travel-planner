"""B(동선 계획) 단계의 날짜별 계획 노드.

관람 시간 · 영업시간 · 주변 음식점 후보를 병렬로 모은 뒤 관광지 정보로 합치고,
LLM으로 관광 순서와 점심·저녁 위치(검색 기준 장소, 예상 시각)를 정한다. 실제 식당은 이후 여행 전체 배정에서 고른다.
"""

from datetime import date, time

from langgraph.runtime import Runtime

from backend.graphs.context import GraphContext
from backend.graphs.state import DailyPlanState
from backend.models.llm_outputs import RouteOrderResponse, StayTimeResult
from backend.models.routes import (
    ExcludedPlace,
    MealPlan,
    PlaceOpeningHours,
    PlaceStayTime,
    PlaceVisitDetails,
    RestaurantCandidate,
    RestaurantDetails,
    RouteOptimizationResult,
    RoutePlace,
)
from backend.prompts.route_optimization import build_route_optimization_prompt, build_stop_block
from backend.prompts.stay_time import build_stay_time_prompt
from backend.rules import (
    EXCLUDED_RESTAURANT_LABELS,
    MEAL_SLOT_INTERVAL_MINUTES,
    MEAL_START_WINDOWS,
    RESTAURANT_RADII_M,
    TIME_BLOCK_MINUTES,
)


# 관람 시간 조사: 관광지별 계획 활동과 여행 페이스를 기준으로 LLM·Google Search로 조사한다.
# 관광지별 프롬프트를 batch로 한 번에 호출하고, 결과를 10분 단위로 올린다.
def collect_stay_times_node(
    state: DailyPlanState,
    runtime: Runtime[GraphContext],
) -> dict:
    daily_input = state["daily_input"]

    if not daily_input.stops:
        return {"stay_times": {}}

    model = runtime.context.services.llm.create("stay_time")
    structured_model = model.with_structured_output(
        StayTimeResult,
        method="json_schema",
    )

    prompts = [
        build_stay_time_prompt(place, daily_input.pace)
        for place in daily_input.stops
    ]

    # 관광지별 조사를 한 번에 호출(입력 순서대로 결과 반환)
    results = structured_model.batch(
        prompts,
        tools=[{"google_search": {}}],
    )

    stay_times: dict[str, PlaceStayTime] = {}

    for place, result in zip(daily_input.stops, results, strict=True):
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


# 관광지 영업시간 조회: Google Places의 regularOpeningHours에서 여행 날짜 요일의 영업시간과 원본 설명을 저장한다.
def collect_opening_hours_node(
    state: DailyPlanState,
    runtime: Runtime[GraphContext],
) -> dict:
    daily_input = state["daily_input"]
    places = runtime.context.services.places

    opening_hours_by_place: dict[str, PlaceOpeningHours] = {}

    for place in daily_input.stops:
        regular_hours = places.get_regular_opening_hours(place.place_id)

        weekday_descriptions = regular_hours.get(
            "weekdayDescriptions"
        )

        opening_hours = select_opening_hours_for_date(
            weekday_descriptions,
            daily_input.travel_date,
        )

        opening_hours_by_place[place.place_id] = PlaceOpeningHours(
            opening_hours=opening_hours,
            weekday_descriptions=weekday_descriptions,
        )

    return {"place_opening_hours": opening_hours_by_place}


# DB의 요일별 상태와 영업 구간을 여행 날짜 0시 기준 분 단위 영업 구간으로 바꾼다.
# 요일 상태가 없거나 unknown이면 None(미확인), closed여도 전날 시작해 자정을 넘긴 구간은 반영한다.
# 겹치거나 맞닿은 구간은 병합한다.
def build_opening_intervals(
    day_status: str | None,
    hour_rows: list[dict],
    travel_date: date,
) -> list[tuple[int, int]] | None:
    # 요일 상태가 없거나(미수집) unknown이면 미확인
    if day_status not in ("open", "closed"):
        return None

    # Google·DB: 일요일=0 / Python: 월요일=0
    google_weekday = (travel_date.weekday() + 1) % 7
    previous_weekday = (google_weekday - 1) % 7

    def to_minutes(value: str) -> int:
        hour, minute = value.split(":")[:2]
        return int(hour) * 60 + int(minute)

    intervals = []

    for row in hour_rows:
        start = to_minutes(row["open_time"])
        end = (
            to_minutes(row["close_time"])
            + row["close_day_offset"] * 1440
        )

        if row["day_of_week"] == google_weekday:
            intervals.append((start, end))

        elif row["day_of_week"] == previous_weekday:
            # 전날 시작해 자정을 넘긴 구간은 당일 0시 이후 부분만 사용
            start -= 1440
            end -= 1440

            if end > 0:
                intervals.append((max(start, 0), end))

    # 겹치거나 연속된 구간 병합
    merged = []
    for start, end in sorted(intervals):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))

    return merged


# 주변 음식점 후보 수집: 출발지·관광지·도착지 좌표로 가장 큰 반경 안의 식사 후보를 조회하고,
# 여행 날짜 요일과 전날 요일의 영업 구간을 한 번에 읽어 변환한다.
# 장소별 후보 관계는 restaurant_candidates, 음식점별 공통 정보는 restaurant_details에 저장한다.
def collect_restaurant_candidates_node(
    state: DailyPlanState,
    runtime: Runtime[GraphContext],
) -> dict:
    daily_input = state["daily_input"]
    restaurants = runtime.context.services.restaurants

    search_radius_m = max(RESTAURANT_RADII_M)

    # Google·DB: 일요일=0 / Python: 월요일=0
    google_weekday = (daily_input.travel_date.weekday() + 1) % 7
    previous_weekday = (google_weekday - 1) % 7

    # 동일한 출발지·도착지 등의 중복 검색 방지
    places_by_id = {
        place.place_id: place
        for place in [
            daily_input.start,
            *daily_input.stops,
            daily_input.end,
        ]
    }

    candidates_by_place = {}
    details_by_id = {}

    # 1. 장소별 반경 내 음식점 전체 조회
    for place_id, place in places_by_id.items():
        rows = restaurants.find_meal_restaurants_within_radius(
            place.latitude,
            place.longitude,
            search_radius_m,
            EXCLUDED_RESTAURANT_LABELS,
        )

        candidates_by_place[place_id] = []

        for row in rows:
            restaurant_id = str(row["restaurant_id"])

            candidates_by_place[place_id].append(
                RestaurantCandidate(
                    restaurant_id=restaurant_id,
                    distance_m=row["distance_m"],
                )
            )

            if restaurant_id not in details_by_id:
                details_by_id[restaurant_id] = RestaurantDetails(
                    restaurant_id=restaurant_id,
                    google_place_id=row["google_place_id"],
                    name=row["display_name"],
                    label=row.get("label"),
                    latitude=row["latitude"],
                    longitude=row["longitude"],
                    address=row["address"],
                )

    # 2. 여행 날짜 요일 상태와 당일·전날 영업 구간 조회
    restaurant_ids = sorted(details_by_id, key=int)
    status_by_id = restaurants.fetch_business_day_statuses(
        restaurant_ids,
        google_weekday,
    )
    hour_rows_by_id = restaurants.fetch_opening_hours(
        restaurant_ids,
        [previous_weekday, google_weekday],
    )

    # 3. 음식점별 여행 날짜의 분 단위 영업 구간 저장
    for restaurant_id, details in details_by_id.items():
        details_by_id[restaurant_id] = details.model_copy(
            update={
                "opening_intervals": build_opening_intervals(
                    status_by_id.get(restaurant_id),
                    hour_rows_by_id.get(restaurant_id, []),
                    daily_input.travel_date,
                ),
            }
        )

    return {
        "restaurant_candidates": candidates_by_place,
        "restaurant_details": details_by_id,
    }


# 관광지 정보 합치기: 병렬로 모은 관람 시간과 영업시간을 관광지별 PlaceVisitDetails로 합친다.
def merge_place_details_node(state: DailyPlanState) -> dict:
    stay_times = state["stay_times"]
    opening_hours_by_place = state["place_opening_hours"]

    place_details: dict[str, PlaceVisitDetails] = {}

    for place in state["daily_input"].stops:
        place_details[place.place_id] = PlaceVisitDetails(
            **stay_times[place.place_id].model_dump(),
            **opening_hours_by_place[place.place_id].model_dump(),
        )

    return {"place_details": place_details}


# 장소별 주변 음식점 수를 LLM에 전달할 텍스트로 구성한다. 음식점 상세 목록은 전달하지 않는다.
# 반경마다 음식점 수와 영업시간 확인·미확인 수, 식사 시작 시각별로 식사가 끝날 때까지 연속 영업하는 음식점 수를 센다.
# 영업시간 미확인 음식점은 시각별 개수에서 제외하고, 같은 Google Place ID는 한 음식점으로 센다.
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
    meal_labels = {"lunch": "점심", "dinner": "저녁"}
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

        # 후보는 거리순. 같은 Google Place ID는 가장 가까운 행만 사용
        restaurants = {}
        for candidate in state["restaurant_candidates"][place.place_id]:
            details = state["restaurant_details"][candidate.restaurant_id]
            key = details.google_place_id
            if key not in restaurants:
                restaurants[key] = (candidate.distance_m, details)

        for radius in RESTAURANT_RADII_M:
            in_radius = [
                details
                for distance, details in restaurants.values()
                if distance <= radius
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
                        any(
                            opened <= slot
                            and slot + meal_minutes <= closed
                            for opened, closed in details.opening_intervals
                        )
                        for details in known
                    )
                    counts.append(f"{format_minutes(slot)} {available}곳")

                lines.append(
                    f"  {meal_labels[meal_type]} 시작 시각별 식사 가능: "
                    + " | ".join(counts)
                )

        blocks.append("\n".join(lines))

    return "\n\n".join(blocks)


# 최적화된 식사 슬롯의 예상 시작부터 종료까지 연속 영업하는 후보가 최소 한 곳 있는지 확인한다.
# 실제 교통 조회 후의 식사 시각을 검사하는 함수는 아니다.
def validate_meal_restaurant_candidates(
    state: DailyPlanState,
    meal_plans: list[MealPlan],
) -> None:
    for meal in meal_plans:
        meal_start = (
            meal.estimated_start_time.hour * 60
            + meal.estimated_start_time.minute
        )
        meal_end = meal_start + meal.duration_minutes

        candidates = state["restaurant_candidates"].get(
            meal.anchor_place_id,
            [],
        )

        has_available_candidate = any(
            opened <= meal_start and meal_end <= closed
            for candidate in candidates
            for opened, closed in (
                state["restaurant_details"][
                    candidate.restaurant_id
                ].opening_intervals or []
            )
        )

        if not has_available_candidate:
            raise ValueError(
                f"{meal.meal_type}: "
                f"{meal.estimated_start_time:%H:%M}부터 "
                f"{meal.duration_minutes}분 동안 영업하는 후보가 없습니다. "
                f"기준 장소: {meal.anchor_place_id}"
            )


# 동선 최적화: 하루 입력, 관광지 정보, 장소별 주변 음식점 수로 관광 순서와 점심·저녁 삽입 위치,
# 검색 기준 장소, 예상 시각을 정한다. 관광지·식사 누락 및 중복, 식사 시간대·기준 장소·후보 적합성을
# 검사하고 번호를 Place ID로 바꿔 optimized_route를 반환한다.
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

    # 1. 식사 시작 허용 시간대 기준으로 식사 포함 여부 결정
    include_lunch = daily_input.start_at <= lunch_end

    include_dinner = (
        daily_input.start_at <= dinner_end
        and daily_input.end_by >= dinner_start
    )

    required_meals = []
    if include_lunch:
        required_meals.append("lunch")
    if include_dinner:
        required_meals.append("dinner")

    meal_minutes = 60 if daily_input.pace == "빼곡" else 90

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
        requested_text = "예" if place.request_id else "아니오"

        stop_blocks.append(
            build_stop_block(number, place, requested_text, details)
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
        meal_types=required_meals,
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

    model = runtime.context.services.llm.create("route_optimization")
    structured_model = model.with_structured_output(
        RouteOrderResponse,
        method="json_schema",
    )

    result = structured_model.invoke(prompt)

    # 5. 관광지 방문·제외 결과 검증
    ordered_numbers = result.ordered_stop_numbers
    excluded_numbers = [
        item.stop_number
        for item in result.excluded_places
    ]

    expected_numbers = list(range(1, stop_count + 1))
    accounted_numbers = ordered_numbers + excluded_numbers

    if sorted(accounted_numbers) != expected_numbers:
        raise ValueError(
            "방문·제외 목록에 관광지가 누락되거나 "
            "중복 또는 유효하지 않은 번호가 포함되었습니다."
        )

    # 6. 식사 포함 여부 검증
    accounted_meals = [
        meal.meal_type
        for meal in result.meal_plans
    ] + [
        meal.meal_type
        for meal in result.unallocated_meals
    ]

    if sorted(accounted_meals) != sorted(required_meals):
        raise ValueError(
            "식사 계획·배치 불가 목록이 식사 포함 정책과 일치하지 않습니다."
        )

    valid_anchor_numbers = {
        0,
        end_place_number,
        *ordered_numbers,
    }

    def seconds_of_day(value: time) -> int:
        if value.tzinfo is not None:
            raise ValueError("식사 시각은 시간대 없는 현지 시각이어야 합니다.")

        return (
            value.hour * 3600
            + value.minute * 60
            + value.second
        )

    day_start = seconds_of_day(daily_input.start_at)
    day_end = seconds_of_day(daily_input.end_by)
    duration_seconds = meal_minutes * 60

    previous_meal_end = None
    previous_visit_count = -1

    # 7. 식사 위치·시각 검증 및 ID 변환
    meal_plans = []

    for meal in result.meal_plans:
        if not 0 <= meal.after_visit_count <= len(ordered_numbers):
            raise ValueError("식사 삽입 위치가 방문 목록 범위를 벗어났습니다.")

        if meal.anchor_place_number not in valid_anchor_numbers:
            raise ValueError("식사 검색 기준 장소가 유효하지 않습니다.")

        estimated_time = time(
            hour=meal.estimated_start_time.hour,
            minute=meal.estimated_start_time.minute,
        )
        window_start, window_end = meal_windows[meal.meal_type]
        meal_start = seconds_of_day(estimated_time)
        meal_end = meal_start + duration_seconds

        if not (
            seconds_of_day(window_start)
            <= meal_start
            <= seconds_of_day(window_end)
        ):
            raise ValueError("식사 시작 시각이 허용 시간대를 벗어났습니다.")

        if meal_start < day_start:
            raise ValueError("식사 시작 시각이 일정 시작보다 빠릅니다.")

        if daily_input.end_time_is_strict and meal_end > day_end:
            raise ValueError("식사 종료 시각이 고정 종료 시각을 넘습니다.")

        if (
            previous_meal_end is not None
            and meal_start < previous_meal_end
        ):
            raise ValueError("식사 순서가 잘못되었거나 식사 시간이 겹칩니다.")

        if meal.after_visit_count < previous_visit_count:
            raise ValueError("식사 순서와 관광지 방문 위치가 일치하지 않습니다.")

        anchor_place = place_by_number[meal.anchor_place_number]

        meal_plans.append(
            MealPlan(
                meal_type=meal.meal_type,
                after_visit_count=meal.after_visit_count,
                anchor_place_id=anchor_place.place_id,
                estimated_start_time=estimated_time,
                duration_minutes=meal_minutes,
            )
        )

        previous_meal_end = meal_end
        previous_visit_count = meal.after_visit_count

    # 8. State에는 번호 대신 실제 Place ID 저장
    validate_meal_restaurant_candidates(state, meal_plans)
    optimized_route = RouteOptimizationResult(
        ordered_place_ids=[
            place_by_number[number].place_id
            for number in ordered_numbers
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
