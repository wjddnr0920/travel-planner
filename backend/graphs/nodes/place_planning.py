"""A(장소 계획) 단계 노드.

요청 장소 조회 → 도시 계획 → (관광지 계획 → 관광지 매핑) ∥ 숙소 검색 ∥ 공항 선정 순서로 실행한다.
도시·관광지 계획은 LLM 응답 직후 구성을 검증하고, 문제가 있으면 이후 검색 비용이 들기 전에 중단한다.
"""

import json
import logging
from datetime import date

from langgraph.runtime import Runtime

from backend.graphs.context import GraphContext
from backend.graphs.state import (
    AirportPlanningUpdate,
    CityPlanningUpdate,
    HotelPlanningUpdate,
    PlaceIdMappingUpdate,
    PlacePlanningUpdate,
    PlaceStageState,
    RequestedPlacesUpdate,
)
from backend.models.llm_outputs import (
    AirportSelectionResult,
    CityPlanningResult,
    PlacePlanningResult,
)
from backend.models.places import (
    ArrivalAirportInfo,
    DayCityPlan,
    DepartureAirportInfo,
    GoogleMapsPlace,
    HotelInfo,
    PlaceIdMappingResult,
    RequestedPlace,
    RequestedPlaceCity,
    RequestedPlaceExclusion,
)
from backend.models.trip_input import TravelPlanningInput
from backend.prompts.airport_selection import build_airport_selection_prompt
from backend.prompts.city_planning import build_city_planning_prompt
from backend.prompts.place_planning import build_place_planning_prompt

logger = logging.getLogger(__name__)


# 입력 초기화: 검증된 여행 입력 모델을 그래프 상태로 바꾼다
def initialize_state(state: TravelPlanningInput) -> dict:
    return state.model_dump()


# 도시 계획: 일차별 방문 도시와 방문 순서, 전체 여행의 숙박 권역을 정한다.
# 응답 직후 일차 누락·중복·기간 밖 일차, 빈 도시명·숙박 권역, 요청 장소의 포함·제외 누락·중복,
# 요청 장소 도시가 일차별 도시 목록에 있는지 확인한다. 재질문은 하지 않는다.
def find_request_id_errors(
    included_ids: list[str],
    excluded_ids: list[str],
    expected_ids: list[str],
) -> list[str]:
    # 처리 대상 요청 장소는 포함·제외 목록 중 정확히 한 곳에 있어야 함
    accounted = included_ids + excluded_ids
    errors = []

    duplicated = sorted({item for item in accounted if accounted.count(item) > 1})
    if duplicated:
        errors.append(f"요청 장소가 중복된 항목: {duplicated}")

    missing = [item for item in expected_ids if item not in accounted]
    if missing:
        errors.append(f"요청 장소 처리가 누락된 항목: {missing}")

    unknown = sorted(set(accounted) - set(expected_ids))
    if unknown:
        errors.append(f"처리 대상이 아닌 요청 장소: {unknown}")

    return errors


def validate_city_plan(
    result: CityPlanningResult,
    entry_date: date,
    departure_date: date,
    requested_places: list[RequestedPlace],
) -> None:
    total_days = (departure_date - entry_date).days + 1
    expected_days = set(range(1, total_days + 1))
    days = [plan.day for plan in result.day_city_plans]

    errors = []

    duplicated_days = sorted({day for day in days if days.count(day) > 1})
    if duplicated_days:
        errors.append(f"중복된 일차: {duplicated_days}")

    missing_days = sorted(expected_days - set(days))
    if missing_days:
        errors.append(f"누락된 일차: {missing_days}")

    out_of_range_days = sorted(set(days) - expected_days)
    if out_of_range_days:
        errors.append(f"여행 기간({total_days}일) 밖의 일차: {out_of_range_days}")

    for plan in result.day_city_plans:
        if any(not city.strip() for city in plan.cities):
            errors.append(f"{plan.day}일차에 빈 도시명이 있습니다.")

    if not result.hotel_area.strip():
        errors.append("숙박 권역이 비어 있습니다.")

    errors.extend(
        find_request_id_errors(
            [item.request_id for item in result.requested_place_cities],
            [item.request_id for item in result.excluded_requested_places],
            [place.request_id for place in requested_places],
        )
    )

    # 관광지 계획에서 요청 장소를 배정할 날을 찾으려면 도시가 일차별 도시 목록에 있어야 함
    planned_cities = {
        city
        for plan in result.day_city_plans
        for city in plan.cities
    }
    for item in result.requested_place_cities:
        if item.city not in planned_cities:
            errors.append(
                f"요청 장소 {item.request_id}의 도시 '{item.city}'가 "
                "일차별 도시 목록에 없습니다."
            )

    if errors:
        raise ValueError("도시 계획 응답 검증 실패: " + " / ".join(errors))


def draft_planning_node(
    state: PlaceStageState,
    runtime: Runtime[GraphContext],
) -> CityPlanningUpdate:
    model = runtime.context.services.llm.create("city_planning")
    structured_model = model.with_structured_output(CityPlanningResult, method="json_schema")
    # 여행 테마에서 web search는 지금은 X
    # 요청 장소는 조회한 주소를 근거로 소재 도시를 판단하게 함
    requested_places = state["requested_places"]
    name_by_request = {
        place.request_id: place.input_name
        for place in requested_places
    }

    requested_places_text = (
        "\n\n".join(
            f"{place.request_id}: {place.input_name}\n"
            f"- Google 장소명: {place.place_name}\n"
            f"- 주소: {place.address}"
            for place in requested_places
        )
        if requested_places
        else "없음"
    )

    reserved_hotel_text = state.get("reserved_hotel") or "없음"

    reserved_flight_text = state.get("reserved_flight") or "없음"

    response = structured_model.invoke(
        build_city_planning_prompt(
            state,
            requested_places_text,
            reserved_hotel_text,
            reserved_flight_text,
        )
    )
    # 이후 단계의 비용이 들기 전에 응답 구성 확인
    validate_city_plan(
        response,
        state["entry_date"],
        state["departure_date"],
        requested_places,
    )

    return {
        "day_city_plans": response.day_city_plans,
        "hotel_area": response.hotel_area,
        "hotel_reason": response.hotel_reason,
        "requested_place_cities": response.requested_place_cities,
        # 제외 기록의 단계 표시와 사용자 입력 이름은 코드가 붙임
        "requested_place_exclusions": [
            RequestedPlaceExclusion(
                request_id=item.request_id,
                input_name=name_by_request[item.request_id],
                stage="city_planning",
                reason=item.reason,
            )
            for item in response.excluded_requested_places
        ],
    }


# 관광지 계획: 도시 계획을 바탕으로 관광지와 방문 활동을 정하고, 요청 장소에는 일차와 활동만 배정한다.
# 응답 직후 모든 일차가 빠짐없이 한 번씩 있는지, 관광지 city가 그날 방문 도시와 정확히 같은지,
# 요청 장소가 배정·제외 중 한 곳에 있고 배정한 날의 방문 도시에 그 도시가 있는지 확인한다.
def validate_place_plan(
    result: PlacePlanningResult,
    day_city_plans: list[DayCityPlan],
    requested_place_cities: list[RequestedPlaceCity],
) -> None:
    cities_by_day = {plan.day: plan.cities for plan in day_city_plans}
    days = [plan.day for plan in result.day_place_plans]

    errors = []

    duplicated_days = sorted({day for day in days if days.count(day) > 1})
    if duplicated_days:
        errors.append(f"관광지 계획이 중복된 일차: {duplicated_days}")

    # 관광지가 없는 날도 places=[]로 명시해야 하므로 빠진 일차는 응답 누락으로 판단
    missing_days = sorted(set(cities_by_day) - set(days))
    if missing_days:
        errors.append(f"관광지 계획이 누락된 일차: {missing_days}")

    unknown_days = sorted(set(days) - set(cities_by_day))
    if unknown_days:
        errors.append(f"도시 계획에 없는 일차: {unknown_days}")

    for day_plan in result.day_place_plans:
        cities = cities_by_day.get(day_plan.day)
        if cities is None:
            continue

        for place in day_plan.places:
            # 동선 최적화에서 관광지의 도시와 권장 도시 순서를 대조하므로 표기까지 일치해야 함
            if place.city not in cities:
                errors.append(
                    f"{day_plan.day}일차 '{place.place_name}'의 city "
                    f"'{place.city}'가 방문 도시 {cities}에 없습니다."
                )

    # 도시 계획에서 도시가 정해진 요청 장소만 이 단계의 처리 대상
    city_by_request = {
        item.request_id: item.city
        for item in requested_place_cities
    }
    errors.extend(
        find_request_id_errors(
            [item.request_id for item in result.requested_place_visits],
            [item.request_id for item in result.excluded_requested_places],
            list(city_by_request),
        )
    )

    for visit in result.requested_place_visits:
        cities = cities_by_day.get(visit.day)
        if cities is None:
            errors.append(
                f"요청 장소 {visit.request_id}의 배정 일차 {visit.day}가 도시 계획에 없습니다."
            )
            continue

        city = city_by_request.get(visit.request_id)
        if city is not None and city not in cities:
            errors.append(
                f"요청 장소 {visit.request_id}의 도시 '{city}'가 "
                f"{visit.day}일차 방문 도시 {cities}에 없습니다."
            )

    if errors:
        raise ValueError("관광지 계획 응답 검증 실패: " + " / ".join(errors))


def place_planning_node(
    state: PlaceStageState,
    runtime: Runtime[GraphContext],
) -> PlacePlanningUpdate:
    model = runtime.context.services.llm.create("place_planning")
    structured_model = model.with_structured_output(PlacePlanningResult, method="json_schema")
    # 도시 계획에서 도시가 정해진 요청 장소만 일차 배정 대상으로 제시
    requested_by_id = {
        place.request_id: place
        for place in state["requested_places"]
    }
    requested_place_cities = state["requested_place_cities"]

    requested_places_text = (
        "\n\n".join(
            f"{item.request_id}: {requested_by_id[item.request_id].input_name}\n"
            f"- 도시: {item.city}\n"
            f"- 주소: {requested_by_id[item.request_id].address}"
            for item in requested_place_cities
        )
        if requested_place_cities
        else "없음"
    )

    day_city_text = "\n".join(
        [
            f"""
Day {plan.day}
- 방문 도시: {" → ".join(plan.cities)}
- 도시 선정 이유: {plan.reason}
"""
            for plan in state["day_city_plans"]
        ]
    )

    response = structured_model.invoke(
        build_place_planning_prompt(state, requested_places_text, day_city_text)
    )

    # 이후 장소 검색 비용이 들기 전에 응답 구성 확인
    validate_place_plan(
        response,
        state["day_city_plans"],
        requested_place_cities,
    )

    return {
        "day_place_plans": response.day_place_plans,
        "requested_place_visits": response.requested_place_visits,
        # 제외 기록의 단계 표시와 사용자 입력 이름은 코드가 붙임
        "requested_place_exclusions": [
            RequestedPlaceExclusion(
                request_id=item.request_id,
                input_name=requested_by_id[item.request_id].input_name,
                stage="place_planning",
                reason=item.reason,
            )
            for item in response.excluded_requested_places
        ],
    }


# 요청 장소 조회: 사용자가 입력한 요청 장소를 LLM을 거치지 않고 입력 그대로 검색한다.
# 앞뒤 공백·빈 값·같은 문자열을 정리한 뒤 검색 전에 입력 순서대로 R1, R2… 번호를 붙인다.
# 검색 결과가 없거나 앞선 요청과 같은 Place ID면 place_lookup 단계의 제외 기록을 남기고 계속 진행한다.
def fetch_requested_places_node(
    state: PlaceStageState,
    runtime: Runtime[GraphContext],
) -> RequestedPlacesUpdate:
    places = runtime.context.services.places

    # 같은 문자열은 같은 요청으로 보고, 앞뒤 공백과 빈 값은 정리
    input_names = list(dict.fromkeys(
        name.strip()
        for name in state.get("visit_place", [])
        if name.strip()
    ))

    requested_places: list[RequestedPlace] = []
    exclusions: list[RequestedPlaceExclusion] = []

    if not input_names:
        return {
            "requested_places": requested_places,
            "requested_place_exclusions": exclusions,
        }

    first_by_place_id: dict[str, RequestedPlace] = {}

    # 검색 전에 번호를 붙여 검색 실패·중복 요청도 번호로 추적
    for number, input_name in enumerate(input_names, start=1):
        request_id = f"R{number}"

        # LLM이 다시 쓴 검색어가 아니라 사용자 입력 그대로 검색
        data = places.search_place(input_name)

        if data is None:
            logger.info("[요청 장소] %s '%s' → 검색 결과 없음, 제외", request_id, input_name)
            exclusions.append(
                RequestedPlaceExclusion(
                    request_id=request_id,
                    input_name=input_name,
                    stage="place_lookup",
                    reason="검색 결과 없음",
                )
            )
            continue

        # 공통 필드가 누락되면 모델 검증 오류 발생
        place = RequestedPlace(
            request_id=request_id,
            input_name=input_name,
            **data,
        )

        first = first_by_place_id.get(place.place_id)
        if first is not None:
            logger.warning(
                "[경고] 요청 장소 중복 제외: %s '%s' (같은 장소: %s '%s')",
                request_id,
                input_name,
                first.request_id,
                first.input_name,
            )
            exclusions.append(
                RequestedPlaceExclusion(
                    request_id=request_id,
                    input_name=input_name,
                    stage="place_lookup",
                    reason=(
                        f"중복 요청 (같은 장소: "
                        f"{first.request_id} '{first.input_name}')"
                    ),
                )
            )
            continue

        # 이름이 모호하면 다른 장소가 잡힐 수 있으므로 조회 결과를 기록
        logger.info(
            "[요청 장소] %s '%s' → %s / %s",
            request_id,
            input_name,
            place.place_name,
            place.address,
        )
        first_by_place_id[place.place_id] = place
        requested_places.append(place)

    return {
        "requested_places": requested_places,
        "requested_place_exclusions": exclusions,
    }


# 관광지 매핑: 관광지 검색어를 실제 Google Maps 장소로 연결하고 방문 활동을 같은 레코드에 담는다.
# 여행 전체에서 같은 Place ID가 여러 번 나오면 요청 장소를 우선하고,
# 추가 관광지끼리는 일차가 빠른 것(같은 일차면 계획 순서가 앞선 것)만 남긴다.
def find_google_place_id_node(
    state: PlaceStageState,
    runtime: Runtime[GraphContext],
) -> PlaceIdMappingUpdate:
    places = runtime.context.services.places

    google_maps_places: list[GoogleMapsPlace] = []
    place_cache: dict[str, dict] = {}

    for day_plan in state["day_place_plans"]:
        for place in day_plan.places:
            if place.search_name not in place_cache:
                data = places.search_place(place.search_name)

                if data is None:
                    raise ValueError(
                        f"관광지 검색 결과가 없습니다: "
                        f"{place.place_name} ({place.search_name})"
                    )

                # 같은 검색어가 여러 번 나와도 검색은 한 번만 수행
                # 캐시에는 Google 응답만 저장해 항목별 일차·도시·활동이 섞이지 않게 함
                place_cache[place.search_name] = data

            # 장소와 활동을 하나의 레코드로 보존
            # 공통 필드가 누락되면 모델 검증 오류 발생
            google_maps_places.append(
                GoogleMapsPlace(
                    day=day_plan.day,
                    city=place.city,
                    search_name=place.search_name,
                    planned_activity=place.planned_activity,
                    **place_cache[place.search_name],
                )
            )

    # 요청 장소는 다시 검색하지 않고 조회 결과와 관광지 계획의 배정으로 레코드 생성
    requested_by_id = {
        place.request_id: place
        for place in state["requested_places"]
    }
    city_by_request = {
        item.request_id: item.city
        for item in state["requested_place_cities"]
    }
    requested_records = [
        GoogleMapsPlace(
            day=visit.day,
            city=city_by_request[visit.request_id],
            # 요청 장소 조회에 실제로 사용한 검색어
            search_name=requested_by_id[visit.request_id].input_name,
            planned_activity=visit.planned_activity,
            request_id=visit.request_id,
            **requested_by_id[visit.request_id].model_dump(
                include={"place_name", "place_id", "latitude", "longitude", "address"}
            ),
        )
        for visit in state["requested_place_visits"]
    ]

    # 요청 장소를 먼저 등록해, 같은 장소인 추가 관광지는 일차와 관계없이 제외
    # 추가 관광지끼리는 먼저 나온 관광지만 유지
    # 일차순 정렬은 안정 정렬이므로 같은 일차 안의 계획 순서는 유지됨
    # 장소와 활동이 한 레코드이므로 함께 유지되거나 함께 제외됨
    unique_places: list[GoogleMapsPlace] = list(requested_records)
    first_by_place_id: dict[str, GoogleMapsPlace] = {
        record.place_id: record
        for record in requested_records
    }

    for place in sorted(google_maps_places, key=lambda item: item.day):
        first = first_by_place_id.get(place.place_id)

        if first is not None:
            request_text = (
                f"요청 장소 {first.request_id} " if first.request_id else ""
            )
            logger.warning(
                "[경고] 중복 관광지 제외: %s일차 '%s' (검색어: %s) — %s%s일차 '%s'과 같은 장소",
                place.day,
                place.place_name,
                place.search_name,
                request_text,
                first.day,
                first.place_name,
            )
            continue

        first_by_place_id[place.place_id] = place
        unique_places.append(place)

    # 일차별 입력 구성 전에 일차순으로 정렬
    unique_places.sort(key=lambda item: item.day)

    result = PlaceIdMappingResult(
        google_maps_places=unique_places,
    )

    return {
        "google_maps_places": result.google_maps_places,
    }


# 숙소 검색: 예약한 호텔이 있으면 해당 호텔을, 없으면 추천 숙박 권역의 호텔을 검색한다.
def hotel_planning_node(
    state: PlaceStageState,
    runtime: Runtime[GraphContext],
) -> HotelPlanningUpdate:
    reserved_hotel = (state.get("reserved_hotel") or "").strip()

    if reserved_hotel:
        search_name = reserved_hotel
    else:
        hotel_area = state.get("hotel_area", "").strip()
        if not hotel_area:
            raise ValueError("숙박 권역이 생성되지 않았습니다.")

        search_name = f"{hotel_area} 호텔"

    data = runtime.context.services.places.search_place(search_name)

    if data is None:
        raise ValueError(
            f"호텔 검색 결과가 없습니다: {search_name}"
        )

    # 공통 필드가 누락되면 모델 검증 오류 발생
    hotel_info = HotelInfo(**data)

    return {
        "hotel_info": hotel_info,
    }


# 공항 선정: 예약 공항 정보 또는 여행 지역을 바탕으로 공항 후보에서 입출국 공항을 고른다.
# 현재는 입국·출국에 같은 공항을 사용한다.
def airport_planning_node(
    state: PlaceStageState,
    runtime: Runtime[GraphContext],
) -> AirportPlanningUpdate:
    prefecture = state["prefecture"]

    candidates = runtime.context.services.airports.list_candidates()

    airport_by_code = {
        airport.airport_code: airport
        for airport in candidates
    }

    reserved_flight = (state.get("reserved_flight") or "").strip()

    if reserved_flight:
        # 공항 코드 또는 DB 공항명으로 매칭
        reserved_airport = airport_by_code.get(
            reserved_flight.upper()
        )

        if reserved_airport is None:
            matches = [
                airport
                for airport in candidates
                if airport.place_name == reserved_flight
            ]

            if len(matches) != 1:
                raise ValueError(
                    f"예약 공항을 DB에서 하나로 매칭할 수 없습니다: "
                    f"{reserved_flight}"
                )

            reserved_airport = matches[0]

        selection = AirportSelectionResult(
            arrival_airport_code=reserved_airport.airport_code,
            departure_airport_code=reserved_airport.airport_code,
        )

    else:
        # 선정에는 공항 코드·이름만 제공
        candidate_text = json.dumps(
            [
                {
                    "airport_code": airport.airport_code,
                    "place_name": airport.place_name,
                }
                for airport in candidates
            ],
            ensure_ascii=False,
            indent=2,
        )

        model = runtime.context.services.llm.create("airport_selection")
        structured_model = model.with_structured_output(
            AirportSelectionResult,
            method="json_schema",
        )

        selection = structured_model.invoke(
            build_airport_selection_prompt(prefecture, candidate_text)
        )

    arrival_code = selection.arrival_airport_code.strip().upper()
    departure_code = selection.departure_airport_code.strip().upper()

    for code in {arrival_code, departure_code}:
        if code not in airport_by_code:
            raise ValueError(
                f"공항 후보에 없는 코드가 선택되었습니다: {code}"
            )

    if arrival_code != departure_code:
        raise ValueError(
            "현재는 입국·출국 공항을 동일하게 선정해야 합니다."
        )

    arrival_airport = airport_by_code[arrival_code]
    departure_airport = airport_by_code[departure_code]

    # Place ID·좌표·주소는 DB 조회 단계의 AirportCandidate에서 검증됨
    return {
        "arrival_airport_info": ArrivalAirportInfo(
            **arrival_airport.model_dump(exclude={"airport_code"})
        ),
        "departure_airport_info": DepartureAirportInfo(
            **departure_airport.model_dump(exclude={"airport_code"})
        ),
    }
