"""테스트용 가짜 외부 서비스·저장소·실행기와 모델 생성 도우미.

LLM·Google Places·Browser Use·Supabase를 호출하지 않는다.
기본 응답은 오사카 2박 3일 여행(요청 장소 R1은 2일차)을 기준으로 한다.
"""

import re
import threading
from collections import defaultdict
from concurrent.futures import Executor, Future
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta, timezone
from uuid import UUID, uuid4

from backend.graphs.route_places import PLACE_FIELDS
from backend.models.itinerary import ItineraryDay, MealRestaurant, MealStop, StopStay, VisitStop
from backend.models.llm_outputs import StayTimeResult
from backend.models.place_photos import PlacePhoto
from backend.models.places import AirportCandidate, AirportDirectoryItem
from backend.models.restaurants import (
    MapRestaurant,
    MatchedRestaurant,
    RegionRestaurant,
    RestaurantDetail,
    RestaurantOpeningDay,
    RestaurantPost,
    RestaurantRegionCounts,
    RestaurantReviewSample,
    SavedRestaurant,
)
from backend.models.routes import DailyRouteInput, RoutePlace, RouteStop
from backend.models.schedule import TransitResult, TransitRoute
from backend.models.trip_days import required_meals
from backend.models.trip_document import TripDocument, TripRun
from backend.repositories.ai_credits import AiCharge, AiCreditStatus, NoAiCredits
from backend.rules import AI_CREDITS_DAILY, AI_CREDITS_ON_SIGNUP, AI_FREE_RUNS_DAILY, MEAL_MINUTES
from backend.services.container import Services

# 도톤보리 부근. 가짜 장소는 모두 이 근처에 둔다
BASE_LAT, BASE_LNG = 34.6687, 135.5013
WEEKDAYS = ["월요일", "화요일", "수요일", "목요일", "금요일", "토요일", "일요일"]


def place_data(place_id: str, name: str, dlat: float = 0.0, dlng: float = 0.0) -> dict:
    # GooglePlacesClient.search_place 반환 형식
    return {
        "place_name": name,
        "place_id": place_id,
        "latitude": BASE_LAT + dlat,
        "longitude": BASE_LNG + dlng,
        "address": f"일본 오사카부 오사카시 {name}",
    }


# 검색어별 가짜 검색 결과
PLACES = {
    "오사카성": place_data("pid-castle", "오사카성", 0.002, 0.001),
    "Dotonbori, Osaka": place_data("pid-dotonbori", "도톤보리"),
    "Kuromon Market, Osaka": place_data("pid-kuromon", "구로몬 시장", 0.0, 0.004),
    "Shinsaibashi, Osaka": place_data("pid-shinsaibashi", "신사이바시", 0.005, 0.0),
    "Ebisubashi, Osaka": place_data("pid-ebisubashi", "에비스바시", 0.001, -0.001),
    "난바역 주변 호텔": place_data("pid-hotel", "난바 호텔", -0.002, 0.0),
}


# 가짜 LLM의 단계별 기본 응답
def city_planning_response(prompt: str) -> dict:
    # 프롬프트의 일차별 활동 가능 시간에서 이동만 하는 날을 뺀 일차에 도시를 배정
    days = [
        int(day)
        for day, detail in re.findall(r"- (\d+)일차\([^)]*\): (.*)", prompt)
        if not detail.startswith("이동만 하는 날")
    ]
    return {
        "day_city_plans": [
            {"day": day, "cities": ["오사카시"], "reason": f"{day}일차 도시 선정 이유"}
            for day in days
        ],
        "hotel_area": "난바역 주변",
        "requested_place_cities": [{"request_id": "R1", "city": "오사카시", "reason": "주소 기준"}],
        "excluded_requested_places": [],
    }


def place_planning_response(prompt: str) -> dict:
    def item(name: str, search_name: str) -> dict:
        return {
            "city": "오사카시",
            "place_name": name,
            "search_name": search_name,
            "reason": "선정 이유",
            "planned_activity": f"{name} 산책",
        }

    return {
        "day_place_plans": [
            {"day": 1, "places": [item("도톤보리", "Dotonbori, Osaka")]},
            {"day": 2, "places": [
                item("구로몬 시장", "Kuromon Market, Osaka"),
                item("신사이바시", "Shinsaibashi, Osaka"),
            ]},
            {"day": 3, "places": [item("에비스바시", "Ebisubashi, Osaka")]},
        ],
        "requested_place_visits": [
            {"request_id": "R1", "day": 2, "planned_activity": "성 외관 산책", "reason": "배정 이유"},
        ],
        "excluded_requested_places": [],
    }


def airport_selection_response(prompt: str) -> dict:
    return {"arrival_airport_code": "KIX", "departure_airport_code": "KIX"}


def activity_filling_response(prompt: str) -> dict:
    # 프롬프트의 관광지 번호마다 "테스트 활동 {번호}"를 채운다
    count = len(re.findall(r"^관광지 번호: \d+$", prompt, flags=re.MULTILINE))
    return {"activities": [
        {"place_number": number, "planned_activity": f"테스트 활동 {number}"}
        for number in range(1, count + 1)
    ]}


def route_optimization_response(prompt: str) -> dict:
    # 모든 관광지를 입력 순서대로 방문하고, 첫 관광지 뒤 점심·마지막 관광지 뒤 저녁을 둔다.
    # 고정 식사(사용자가 고른 식당)가 있으면 적힌 끼니에 그 번호를 쓴다
    stop_count = prompt.count("관광지 번호: ")
    fixed_numbers = {
        {"점심": "lunch", "저녁": "dinner"}[label]: int(number)
        for number, label in re.findall(r"고정 식사 번호: (\d+)\n끼니: (점심|저녁)", prompt)
    }
    meals = []
    if "점심 포함 대상: 예" in prompt:
        meals.append({
            "meal_type": "lunch",
            "after_visit_count": min(1, stop_count),
            "anchor_place_number": 1 if stop_count else 0,
            "estimated_start_time": "12:00",
            "fixed_meal_number": None,
        })
    if "저녁 포함 대상: 예" in prompt:
        meals.append({
            "meal_type": "dinner",
            "after_visit_count": stop_count,
            "anchor_place_number": stop_count if stop_count else stop_count + 1,
            "estimated_start_time": "18:00",
            "fixed_meal_number": None,
        })
    for meal in meals:
        meal["fixed_meal_number"] = fixed_numbers.get(meal["meal_type"])
    return {
        "ordered_stop_numbers": list(range(1, stop_count + 1)),
        "excluded_places": [],
        "meal_plans": meals,
        "unallocated_meals": [],
        "reason": "테스트 동선",
    }


def fail_second_day_route(prompt: str) -> dict:
    # 2일차 동선 최적화 호출에서만 외부 오류가 난다
    if "여행 날짜: 2027-01-16" in prompt:
        raise RuntimeError("LLM 호출 실패")
    return route_optimization_response(prompt)


def transit_parsing_response(prompt: str) -> dict:
    # 요청 출발 5분 뒤 출발해 15분 걸리는 경로 하나
    requested = datetime.fromisoformat(re.search(r"요청 출발 일시는 (\S+)이다\.", prompt).group(1))
    return {"routes": [{
        "departure_at": (requested + timedelta(minutes=5)).isoformat(),
        "arrival_at": (requested + timedelta(minutes=20)).isoformat(),
        "duration_minutes": 15,
        "walking_only": False,
        "route_summary": "테스트 노선",
    }]}


DEFAULT_RESPONSES = {
    "city_planning": city_planning_response,
    "place_planning": place_planning_response,
    "airport_selection": airport_selection_response,
    "activity_filling": activity_filling_response,
    "route_optimization": route_optimization_response,
    "transit_parsing": transit_parsing_response,
}


class FakeLlm:
    """LlmFactory 대신 쓰는 가짜. 단계별 응답 함수로 구조화 출력을 만들고 받은 프롬프트를 기록한다."""

    def __init__(self, responses: dict | None = None):
        self.responses = {**DEFAULT_RESPONSES, **(responses or {})}
        self.prompts: dict[str, list[str]] = defaultdict(list)
        self._lock = threading.Lock()

    def create(self, stage: str) -> "_FakeModel":
        return _FakeModel(self, stage)


class _FakeModel:
    def __init__(self, llm: FakeLlm, stage: str):
        self._llm = llm
        self._stage = stage

    def with_structured_output(self, schema, method):
        return _FakeStructuredModel(self._llm, self._stage, schema)


class _FakeStructuredModel:
    def __init__(self, llm: FakeLlm, stage: str, schema):
        self._llm = llm
        self._stage = stage
        self._schema = schema

    def invoke(self, prompt: str):
        with self._llm._lock:
            self._llm.prompts[self._stage].append(prompt)
        return self._schema.model_validate(self._llm.responses[self._stage](prompt))

    def batch(self, prompts: list[str], **kwargs):
        return [self.invoke(prompt) for prompt in prompts]


class FakeStayTime:
    """StayTimeResearcher 대신 쓰는 가짜. 관광지마다 같은 관람 시간을 돌려주고 받은 프롬프트를 기록한다."""

    def __init__(self):
        self.prompts: list[str] = []

    def research(self, prompts: list[str]) -> list[StayTimeResult]:
        self.prompts.extend(prompts)
        return [StayTimeResult(minutes=45, reason="테스트 관람 시간") for _ in prompts]


class FakePlaces:
    """GooglePlacesClient 대신 쓰는 가짜. 검색어별 결과를 돌려주고 검색어를 기록한다."""

    def __init__(self, places: dict | None = None):
        self.places = dict(PLACES if places is None else places)
        self.searches: list[str] = []

    def search_place(self, search_name: str) -> dict | None:
        self.searches.append(search_name)
        return self.places.get(search_name)


class FakePlaceOpeningHours:
    """PlaceOpeningHoursService 대신 쓰는 가짜. 영업시간 표 대신 메모리(hours)에 남기고, 조회한 장소 ID를 기록한다.

    처음 보는 곳은 매일 09:00~21:00 영업으로, failing_ids에 넣은 곳은 조회하지 못한 것으로 응답한다.
    """

    def __init__(self):
        self.hours: dict[str, dict] = {}
        self.lookups: list[str] = []
        self.failing_ids: frozenset[str] = frozenset()

    def stored(self, place_ids: list[str]) -> dict[str, dict]:
        return {place_id: self.hours[place_id] for place_id in place_ids if place_id in self.hours}

    def look_up(self, place_ids: list[str]) -> dict[str, dict | None]:
        missing = [place_id for place_id in place_ids if place_id not in self.hours]
        self.lookups.extend(missing)
        for place_id in missing:
            if place_id not in self.failing_ids:
                self.hours[place_id] = {
                    "periods": [
                        {"open": {"day": day, "hour": 9, "minute": 0}, "close": {"day": day, "hour": 21, "minute": 0}}
                        for day in range(7)
                    ],
                    "weekdayDescriptions": [f"{day}: 오전 9:00~오후 9:00" for day in WEEKDAYS],
                }
        return {place_id: self.hours.get(place_id) for place_id in place_ids}


class FakeAirports:
    def list_candidates(self) -> list[AirportCandidate]:
        return [
            AirportCandidate(
                airport_code="ITM", place_name="오사카 국제공항", place_id="pid-itm",
                latitude=34.7855, longitude=135.4382, address="일본 오사카부 도요나카시",
            ),
            AirportCandidate(
                airport_code="KIX", place_name="간사이 국제공항", place_id="pid-kix",
                latitude=34.4320, longitude=135.2304, address="일본 오사카부 이즈미사노시",
            ),
        ]

    def list_directory(self) -> list[AirportDirectoryItem]:
        return [
            AirportDirectoryItem(
                airport_code=airport.airport_code, airport_name=airport.place_name, prefecture="오사카부",
                service_area="간사이", google_place_id=airport.place_id, lat=airport.latitude,
                lng=airport.longitude, address=airport.address, airlines=["대한항공"],
            )
            for airport in self.list_candidates()
        ]


class FakeRestaurants:
    """RestaurantRepository 대신 쓰는 가짜.

    기준 좌표마다 같은 음식점 3곳(120m·450m·900m)을 돌려주고, 모든 요일 11:00~22:00 영업으로 응답한다.
    unknown_ids에 넣은 음식점은 요일 영업 상태를 unknown(영업시간 미확인)으로, closed_ids에 넣은 음식점은
    closed(영업 구간 없음, 쉬는 날)로 응답한다.
    식당 둘러보기 곳 수는 오사카 3곳(식당: 라멘 2·돈카츠·튀김 1)·교토 1곳(카페·디저트: 카페)으로 응답한다.
    지역 식당 목록은 오사카에만 두 곳이 있고, 식당 정보는 1번 식당만 있다. 메인 화면 후기는 1번 식당의 후기 하나다.
    사진은 1번 식당에만 있다(장소 ID g-1). 음식점 후보의 게시글 수는 1번이 2개(후기 1개, 만족), 나머지는 1개(후기 없음)다.
    """

    def __init__(self, open_time: str = "11:00:00", close_time: str = "22:00:00"):
        self.open_time = open_time
        self.close_time = close_time
        self.unknown_ids: frozenset[str] = frozenset()
        self.closed_ids: frozenset[str] = frozenset()
        self.radius_queries: list[tuple] = []
        self.restaurant_queries: list[list[str]] = []
        self.hour_queries: list[tuple] = []
        self.review_sample_limits: list[int] = []

    def find_restaurants_within_radius(self, latitude, longitude, radius_m, group) -> list[dict]:
        self.radius_queries.append((latitude, longitude, radius_m, group))
        return [
            {
                "restaurant_id": restaurant_id,
                "google_place_id": f"g-{restaurant_id}",
                "display_name": f"식당 {restaurant_id}",
                "address": f"주소 {restaurant_id}",
                "label": "라멘 전문점",
                "category": "라멘",
                "distance_m": distance,
                "latitude": latitude + 0.001,
                "longitude": longitude,
            }
            for restaurant_id, distance in (("1", 120.0), ("2", 450.0), ("3", 900.0))
        ]

    def fetch_restaurants(self, restaurant_ids) -> list[dict]:
        # 반경 조회와 같은 음식점 1~3번만 있다. 좌표는 기준점에서 북쪽으로 0.001도(약 111m)씩 떨어져 있다
        self.restaurant_queries.append(list(restaurant_ids))
        return [
            {
                "restaurant_id": restaurant_id,
                "google_place_id": f"g-{restaurant_id}",
                "display_name": f"식당 {restaurant_id}",
                "address": f"주소 {restaurant_id}",
                "label": "라멘 전문점",
                "category": "라멘",
                "latitude": BASE_LAT + 0.001 * int(restaurant_id),
                "longitude": BASE_LNG,
            }
            for restaurant_id in restaurant_ids
            if restaurant_id in ("1", "2", "3")
        ]

    def fetch_business_day_statuses(self, restaurant_ids, day_of_week) -> dict[str, str]:
        return {
            restaurant_id: (
                "unknown" if restaurant_id in self.unknown_ids
                else "closed" if restaurant_id in self.closed_ids
                else "open"
            )
            for restaurant_id in restaurant_ids
        }

    def fetch_opening_hours(self, restaurant_ids, days_of_week) -> dict[str, list[dict]]:
        self.hour_queries.append((list(restaurant_ids), list(days_of_week)))
        return {
            restaurant_id: [
                {
                    "restaurant_id": restaurant_id,
                    "day_of_week": day,
                    "open_time": self.open_time,
                    "close_time": self.close_time,
                    "close_day_offset": 0,
                }
                for day in days_of_week
            ]
            for restaurant_id in restaurant_ids
            if restaurant_id not in self.closed_ids
        }

    def fetch_visit_stats(self, restaurant_ids, photo_url) -> dict[str, dict]:
        return {
            restaurant_id: (
                {
                    "post_count": 2, "review_count": 1, "sentiment_counts": {"만족": 1, "보통": 0, "불만족": 0},
                    "photo_url": photo_url("g-1/small.jpg"),
                }
                if restaurant_id == "1"
                else {
                    "post_count": 1, "review_count": 0, "sentiment_counts": {"만족": 0, "보통": 0, "불만족": 0},
                    "photo_url": None,
                }
            )
            for restaurant_id in restaurant_ids
        }

    def count_by_region(self) -> RestaurantRegionCounts:
        return RestaurantRegionCounts(
            scope_counts={"식당": 3, "카페·디저트": 1},
            prefecture_counts={"Osaka": 3, "Kyoto": 1},
            category_counts={"라멘": 2, "돈카츠·튀김": 1, "카페": 1},
        )

    def list_region_restaurants(self, prefecture, photo_url) -> list[RegionRestaurant]:
        # 오사카의 1·2번과 고베의 5번. 도도부현을 주지 않으면(None) 모두 준다
        restaurants = [
            RegionRestaurant(
                restaurant_id="1", name="식당 1", prefecture="Osaka", city="Osaka", scope="식당", category="라멘",
                latitude=BASE_LAT + 0.001, longitude=BASE_LNG, post_count=2, review_count=1,
                sentiment_counts={"만족": 1, "보통": 0, "불만족": 0}, photo_url=photo_url("g-1/small.jpg"),
            ),
            RegionRestaurant(
                restaurant_id="2", name="식당 2", prefecture="Osaka", city=None, scope="카페·디저트", category="카페",
                latitude=BASE_LAT + 0.002, longitude=BASE_LNG, post_count=1, review_count=0,
                sentiment_counts={"만족": 0, "보통": 0, "불만족": 0}, photo_url=None,
            ),
            RegionRestaurant(
                restaurant_id="5", name="식당 5", prefecture="Hyogo", city="Kobe", scope="식당", category="스테이크·철판구이",
                latitude=34.6913, longitude=135.183, post_count=1, review_count=1,
                sentiment_counts={"만족": 1, "보통": 0, "불만족": 0}, photo_url=None,
            ),
        ]
        return [item for item in restaurants if prefecture in (None, item.prefecture)]

    def list_map_restaurants(self) -> list[MapRestaurant]:
        # 오사카의 1·2번(지역 목록과 같음)과 교토의 4번
        return [
            MapRestaurant(restaurant_id="1", name="식당 1", scope="식당", category="라멘", latitude=BASE_LAT + 0.001, longitude=BASE_LNG),
            MapRestaurant(
                restaurant_id="2", name="식당 2", scope="카페·디저트", category="카페", latitude=BASE_LAT + 0.002, longitude=BASE_LNG
            ),
            MapRestaurant(restaurant_id="4", name="식당 4", scope="식당", category="우동·소바", latitude=35.0037, longitude=135.7788),
        ]

    def fetch_restaurants_by_place_ids(self, place_ids) -> list[MatchedRestaurant]:
        # 1번 라멘 식당은 후기가 있고, 2번 카페는 게시글만 있다
        known = [
            MatchedRestaurant(
                restaurant_id="1", google_place_id="g-1", name="식당 1", address="주소 1", scope="식당", category="라멘",
                latitude=BASE_LAT + 0.001, longitude=BASE_LNG, review_count=1,
            ),
            MatchedRestaurant(
                restaurant_id="2", google_place_id="g-2", name="식당 2", address="주소 2", scope="카페·디저트", category="카페",
                latitude=BASE_LAT + 0.002, longitude=BASE_LNG, review_count=0,
            ),
        ]
        return [restaurant for restaurant in known if restaurant.google_place_id in place_ids]

    def fetch_saved_restaurants(self, restaurant_ids, photo_url) -> list[SavedRestaurant]:
        # 반경 조회와 같은 음식점 1~3번만 있다(받은 순서대로). 1번 라멘 식당만 사진이 있고, 2번은 카페, 3번은 바다
        kinds = {"1": ("식당", "라멘"), "2": ("카페·디저트", "카페"), "3": ("이자카야·바", "바")}
        return [
            SavedRestaurant(
                restaurant_id=restaurant_id, google_place_id=f"g-{restaurant_id}", name=f"식당 {restaurant_id}",
                address=f"주소 {restaurant_id}", scope=kinds[restaurant_id][0], category=kinds[restaurant_id][1],
                latitude=BASE_LAT + 0.001 * int(restaurant_id), longitude=BASE_LNG,
                photo=(
                    PlacePhoto(
                        small_url=photo_url("g-1/small.jpg"), large_url=photo_url("g-1/large.jpg"), author_name="작성자 1",
                        author_uri="https://maps.google.com/contrib/1", google_maps_uri="https://maps.google.com/photos/1",
                    )
                    if restaurant_id == "1"
                    else None
                ),
            )
            for restaurant_id in restaurant_ids
            if restaurant_id in kinds
        ]

    def get_restaurant_detail(self, restaurant_id, photo_url) -> RestaurantDetail | None:
        # 1번 식당은 매일 11:00~22:00 영업하고, 후기 하나와 평가가 없는 글 하나, 사진이 있다
        if restaurant_id != 1:
            return None
        return RestaurantDetail(
            restaurant_id="1", google_place_id="g-1", name="식당 1", prefecture="Osaka", scope="식당", category="라멘",
            address="주소 1", google_map_url="https://maps.google.com/?cid=1",
            latitude=BASE_LAT + 0.001, longitude=BASE_LNG,
            opening_hours=[RestaurantOpeningDay(day_of_week=day, status="open", intervals=[(660, 1320)]) for day in range(7)],
            posts=[
                RestaurantPost(
                    post_url="https://example.com/posts/2", sentiment="만족", text="국물이 진하고 면이 쫄깃하다는 후기예요."
                ),
                RestaurantPost(post_url="https://example.com/posts/1", sentiment=None, text=None),
            ],
            photo=PlacePhoto(
                small_url=photo_url("g-1/small.jpg"), large_url=photo_url("g-1/large.jpg"), author_name="작성자 1",
                author_uri="https://maps.google.com/contrib/1", google_maps_uri="https://maps.google.com/photos/1",
            ),
        )

    def pick_review_samples(self, limit) -> list[RestaurantReviewSample]:
        self.review_sample_limits.append(limit)
        return [
            RestaurantReviewSample(
                restaurant_id="1", name="식당 1", prefecture="Osaka", category="라멘", sentiment="만족",
                text="국물이 진하고 면이 쫄깃하다는 후기예요.", post_url="https://example.com/posts/2",
            )
        ]


class FakeTransit:
    """CachedTransitProvider 대신 쓰는 가짜. 단계·날짜를 열어도 자신을 돌려주고, 모든 구간을 정해진 시간(분)으로 응답한다."""

    def __init__(self, minutes: int = 15):
        self.minutes = minutes
        self.calls: list[tuple] = []

    @contextmanager
    def open_session(self):
        yield self

    @contextmanager
    def open_day(self):
        yield self

    def lookup(self, origin, destination, departure_at) -> TransitResult:
        self.calls.append((origin.place_id, destination.place_id, departure_at))
        arrival_at = departure_at + timedelta(minutes=self.minutes)
        summary = f"{origin.place_name} → {destination.place_name}"
        return TransitResult(
            success=True,
            departure_at=departure_at,
            arrival_at=arrival_at,
            route_summary=summary,
            # 고른 경로와 10분 늦게 떠나는 경로
            routes=[
                TransitRoute(departure_at=departure_at + delay, arrival_at=arrival_at + delay, route_summary=summary)
                for delay in (timedelta(0), timedelta(minutes=10))
            ],
        )


class FakePlacePhotos:
    """PlacePhotoService 대신 쓰는 가짜. 요청받은 장소 ID를 기록하고, 모든 장소에 사진이 있다고 응답한다."""

    def __init__(self):
        self.requests: list[list[str]] = []

    def public_url(self, path: str) -> str:
        return f"https://photos.test/{path}"

    def photos_for(self, place_ids: list[str]) -> dict[str, PlacePhoto | None]:
        self.requests.append(list(place_ids))
        return {
            place_id: PlacePhoto(
                small_url=self.public_url(f"{place_id}/small.jpg"), large_url=self.public_url(f"{place_id}/large.jpg"),
                author_name="작성자", author_uri=None, google_maps_uri=None,
            )
            for place_id in place_ids
        }


def build_fake_services(**overrides) -> Services:
    services = {
        "places": FakePlaces(),
        "llm": FakeLlm(),
        "stay_time": FakeStayTime(),
        "transit": FakeTransit(),
        "airports": FakeAirports(),
        "restaurants": FakeRestaurants(),
        "place_opening_hours": FakePlaceOpeningHours(),
        "place_photos": FakePlacePhotos(),
    }
    services.update(overrides)
    return Services(**services)


def new_trip_document(trip_input: dict, mode: str = "ai") -> TripDocument:
    # 생성 직후의 여행 문서. 입력만 있고 일정과 시간표는 없다
    now = datetime.now(timezone.utc)
    return TripDocument(
        id=uuid4(), mode=mode, revision=1, input=trip_input,
        itinerary=None, schedule=None, created_at=now, updated_at=now,
    )


class FakeAiCredits:
    """ai_credits 표와 AiCreditRepository 대신 쓰는 메모리 저장소. 계정마다 (남은 횟수, 마지막으로 채운 날짜)와 그날 쓴 무료 횟수."""

    def __init__(self):
        self.rows: dict[UUID, tuple[int, date]] = {}
        self.free_used: dict[UUID, int] = defaultdict(int)

    def _refilled(self, owner_id, today) -> int | None:
        # 날짜가 바뀌었으면 채운 뒤의 남은 횟수. 아직 쓴 적이 없으면 None
        if owner_id not in self.rows:
            return None
        balance, refilled_on = self.rows[owner_id]
        return max(balance, AI_CREDITS_DAILY) if refilled_on < today else balance

    def _free_used_today(self, owner_id, today) -> int:
        # 날짜가 바뀌었거나 아직 쓴 적이 없으면 0
        return self.free_used[owner_id] if owner_id in self.rows and self.rows[owner_id][1] >= today else 0

    def _save(self, charge: AiCharge, balance: int, free_used: int) -> None:
        self.rows[charge.owner_id] = (balance, charge.today)
        self.free_used[charge.owner_id] = free_used

    def use(self, charge: AiCharge) -> None:
        balance = self._refilled(charge.owner_id, charge.today)
        balance = AI_CREDITS_ON_SIGNUP if balance is None else balance
        if balance <= 0:
            raise NoAiCredits
        self._save(charge, balance - 1, self._free_used_today(charge.owner_id, charge.today))

    def use_free(self, charge: AiCharge) -> bool:
        # 실패한 날만 다시 만들 때 무료 1번을 쓴다. 다 썼으면 False
        free_used = self._free_used_today(charge.owner_id, charge.today)
        if charge.owner_id not in self.rows or free_used >= AI_FREE_RUNS_DAILY:
            return False
        self._save(charge, self._refilled(charge.owner_id, charge.today), free_used + 1)
        return True

    def refund(self, charge: AiCharge) -> bool:
        # 실패로 끝난 실행에 쓴 사용권을 돌려주고 무료 1번을 쓴다. 다 썼으면 돌려주지 않고 False
        free_used = self._free_used_today(charge.owner_id, charge.today)
        if free_used >= AI_FREE_RUNS_DAILY:
            return False
        balance, refilled_on = self.rows[charge.owner_id]
        balance = max(balance + 1, AI_CREDITS_DAILY) if refilled_on < charge.today else balance + 1
        self._save(charge, balance, free_used + 1)
        return True

    def refund_interrupted(self, owner_id, charged: bool, free: bool) -> None:
        # 서버 문제로 끊긴 실행에 쓴 사용권이나 무료 횟수를 그대로 돌려준다. 세지 않는 계정은 기록이 없다
        if owner_id not in self.rows:
            return
        balance, refilled_on = self.rows[owner_id]
        if charged:
            self.rows[owner_id] = (balance + 1, refilled_on)
        elif free:
            self.free_used[owner_id] = max(self.free_used[owner_id] - 1, 0)

    def status(self, owner_id, today) -> AiCreditStatus:
        balance = self._refilled(owner_id, today)
        return AiCreditStatus(
            balance=AI_CREDITS_ON_SIGNUP if balance is None else balance,
            free_left=AI_FREE_RUNS_DAILY - self._free_used_today(owner_id, today),
        )


class FakeTripRepository:
    """TripRepository 대신 쓰는 메모리 저장소. 실행 진행 갱신을 순서대로 기록한다."""

    def __init__(self):
        self.trips: dict[UUID, TripDocument] = {}
        self.runs: dict[UUID, TripRun] = {}
        self.progress: list[tuple] = []
        # 여행별 찜한 식당 ID(찜한 순서)
        self.saved_restaurants: dict[UUID, list[str]] = {}
        # 여행별 주인(만든 계정)
        self.owners: dict[UUID, UUID] = {}
        # AI 사용권(실행을 만들 때 쓰고, 실패하면 돌려준다. 실패 때문에 사용권 없이 넘어가는 횟수는 하루 상한이 있다)
        self.credits = FakeAiCredits()

    def create_trip_with_run(self, mode, trip_input, owner_id, charge) -> tuple[TripDocument, TripRun]:
        if charge is not None:
            self.credits.use(charge)
        trip = new_trip_document(trip_input, mode)
        self.trips[trip.id] = trip
        self.owners[trip.id] = owner_id
        return trip, self._new_run(trip.id, "places", None, trip.revision, charge is not None)

    def create_manual_trip(self, trip_input, itinerary, owner_id) -> TripDocument:
        trip = new_trip_document(trip_input, "manual").model_copy(update={"itinerary": itinerary})
        self.trips[trip.id] = trip
        self.owners[trip.id] = owner_id
        return trip

    def _has_active_run(self, trip_id) -> bool:
        return any(run.trip_id == trip_id and run.status in ("queued", "running") for run in self.runs.values())

    def create_run(self, trip_id, stage, days, base_revision, charge, failed_days_only=False) -> TripRun | None:
        # 문서 revision이 바뀌었거나 대기·실행 중인 실행이 있으면 만들지 않는다. 사용권이 없으면 NoAiCredits.
        # 실패한 날만 다시 만드는 실행은 무료 횟수가 남아 있으면 사용권을 쓰지 않는다
        if self.trips[trip_id].revision != base_revision or self._has_active_run(trip_id):
            return None
        charged = charge is not None and not (failed_days_only and self.credits.use_free(charge))
        if charged:
            self.credits.use(charge)
        return self._new_run(trip_id, stage, days, base_revision, charged)

    def _new_run(self, trip_id, stage, days, base_revision, charged) -> TripRun:
        run = TripRun(
            id=uuid4(), trip_id=trip_id, status="queued", stage=stage, days=days, done_days=None,
            total_days=None, error=None, base_revision=base_revision, charged=charged,
            created_at=datetime.now(timezone.utc), started_at=None, finished_at=None,
        )
        self.runs[run.id] = run
        return run

    def save_edit(self, trip_id, trip_input, itinerary, revision, clear_schedule) -> TripDocument | None:
        trip = self.trips[trip_id]
        if trip.revision != revision or self._has_active_run(trip_id):
            return None

        self.trips[trip_id] = trip.model_copy(update={
            "input": trip_input, "itinerary": itinerary, "schedule": None if clear_schedule else trip.schedule,
            "revision": trip.revision + 1, "updated_at": datetime.now(timezone.utc),
        })
        return self.trips[trip_id]

    def get_trip(self, trip_id) -> TripDocument | None:
        return self.trips.get(trip_id)

    def get_owned_trip(self, trip_id, owner_id) -> TripDocument | None:
        return self.trips.get(trip_id) if self.owns_trip(trip_id, owner_id) else None

    def owns_trip(self, trip_id, owner_id) -> bool:
        return self.owners.get(trip_id) == owner_id

    def list_owned_trips(self, owner_id, offset, limit) -> tuple[list[tuple[TripDocument, TripRun | None]], int]:
        # 최근에 고친 순(같은 시각이면 ID 순)
        owned = sorted(
            (trip for trip in self.trips.values() if self.owners[trip.id] == owner_id),
            key=lambda trip: str(trip.id),
        )
        owned.sort(key=lambda trip: trip.updated_at, reverse=True)
        return [(trip, self.get_latest_run(trip.id)) for trip in owned[offset:offset + limit]], len(owned)

    def delete_trip(self, trip_id, owner_id) -> bool:
        # 대기·실행 중인 실행이 있으면 지우지 않는다. 찜과 실행 기록은 여행과 함께 지운다
        if not self.owns_trip(trip_id, owner_id) or self._has_active_run(trip_id):
            return False
        del self.trips[trip_id], self.owners[trip_id]
        self.saved_restaurants.pop(trip_id, None)
        self.runs = {run_id: run for run_id, run in self.runs.items() if run.trip_id != trip_id}
        return True

    def list_saved_restaurants(self, trip_id) -> list[str]:
        return list(self.saved_restaurants.get(trip_id, []))

    def save_restaurant(self, trip_id, restaurant_id) -> None:
        saved = self.saved_restaurants.setdefault(trip_id, [])
        if str(restaurant_id) not in saved:
            saved.append(str(restaurant_id))

    def unsave_restaurant(self, trip_id, restaurant_id) -> None:
        saved = self.saved_restaurants.get(trip_id, [])
        if str(restaurant_id) in saved:
            saved.remove(str(restaurant_id))

    def get_latest_run(self, trip_id) -> TripRun | None:
        # 실행은 만든 순서대로 들어 있다(같은 시각에 만든 실행도 순서가 정해진다)
        runs = [run for run in self.runs.values() if run.trip_id == trip_id]
        return runs[-1] if runs else None

    def get_run(self, trip_id, run_id) -> TripRun | None:
        run = self.runs.get(run_id)
        return run if run is not None and run.trip_id == trip_id else None

    def _update_run(self, run_id, **fields) -> None:
        self.runs[run_id] = self.runs[run_id].model_copy(update=fields)

    def start_run(self, run_id) -> None:
        self._update_run(run_id, status="running", started_at=datetime.now(timezone.utc))

    def update_run_progress(self, run_id, done_days, total_days) -> None:
        self.progress.append((self.runs[run_id].stage, done_days, total_days))
        self._update_run(run_id, done_days=done_days, total_days=total_days)

    def save_run_result(self, run, updates) -> bool:
        trip = self.trips[run.trip_id]
        if trip.revision != run.base_revision:
            return False

        self.trips[run.trip_id] = trip.model_copy(update={
            **updates, "revision": trip.revision + 1, "updated_at": datetime.now(timezone.utc),
        })
        self._update_run(run.id, status="succeeded", finished_at=datetime.now(timezone.utc))
        return True

    def fail_run(self, run_id, error, today) -> None:
        # 실행하다 실패한 실행. 사용권을 쓴 실행이면 오늘 무료 횟수가 남아 있을 때만 주인에게 돌려준다
        run = self.runs[run_id]
        if run.status not in ("queued", "running"):
            return
        refunded = run.charged and self.credits.refund(AiCharge(self.owners[run.trip_id], today))
        self._update_run(
            run_id, status="failed", error=error, finished_at=datetime.now(timezone.utc), charged=run.charged and not refunded,
        )

    def fail_run_if_active(self, run_id, error) -> TripRun | None:
        # 서버 문제로 끊긴 실행. 쓴 사용권과 무료 횟수를 늘 돌려준다
        run = self.runs[run_id]
        if run.status not in ("queued", "running"):
            return None
        # 시간표 실행은 사용권도 무료 횟수도 쓰지 않았다
        self.credits.refund_interrupted(self.owners[run.trip_id], run.charged, not run.charged and run.stage != "schedule")
        self._update_run(run_id, status="failed", error=error, finished_at=datetime.now(timezone.utc), charged=False)
        return self.runs[run_id]

    def fail_active_runs(self, error) -> int:
        return sum(self.fail_run_if_active(run_id, error) is not None for run_id in list(self.runs))


class ImmediateExecutor(Executor):
    """작업을 제출하는 자리에서 바로 실행한다. API 테스트에서 요청 안에 실행을 끝낸다."""

    def submit(self, fn, /, *args, **kwargs) -> Future:
        future = Future()
        try:
            future.set_result(fn(*args, **kwargs))
        except BaseException as error:
            future.set_exception(error)
        return future


# 모델 생성 도우미
def route_place(place_id: str, place_type: str = "attraction", **fields) -> RoutePlace:
    values = {
        "place_name": place_id,
        "latitude": BASE_LAT,
        "longitude": BASE_LNG,
        "address": f"주소 {place_id}",
    }
    values.update(fields)
    return RoutePlace(place_type=place_type, place_id=place_id, **values)


def route_stop(place_id: str, requested: bool = False, **fields) -> RouteStop:
    # 동선 입력의 들를 곳
    return RouteStop(requested=requested, **{**route_place(place_id).model_dump(), **fields})


def visit_stop(place_id: str, kind: str = "attraction", minutes: int = 60, source: str = "default", **fields) -> VisitStop:
    # 일정의 들를 곳(사용자가 넣은 곳). 칸 ID는 장소 ID로 정한다
    return VisitStop(**{
        "id": f"stop-{place_id}", "kind": kind, "added_by": "user", "stay": StopStay(minutes=minutes, source=source),
        **route_place(place_id).model_dump(include=PLACE_FIELDS), **fields,
    })


def meal_stop(
    meal_type: str,
    restaurant_id: str | None = "1",
    google_place_id: str | None = None,
    minutes: int = 60,
    source: str = "default",
    **fields,
) -> MealStop:
    # 일정의 식사(사용자가 고른 식당). 지도·검색으로 고른 식당은 restaurant_id 없이 google_place_id만 준다
    place_id = google_place_id or f"g-{restaurant_id}"
    return MealStop(**{
        "id": f"meal-{meal_type}-{place_id}", "kind": "meal", "meal_type": meal_type,
        "restaurant": MealRestaurant(
            restaurant_id=restaurant_id, google_place_id=place_id, name=f"식당 {restaurant_id or place_id}",
            latitude=BASE_LAT + 0.001, longitude=BASE_LNG, address=f"주소 {place_id}",
            category=None if restaurant_id is None else "라멘",
        ),
        "planned_start": None, "chosen": True, "stay": StopStay(minutes=minutes, source=source), **fields,
    })


def itinerary_day(day: int, *stops: VisitStop | MealStop, **fields) -> ItineraryDay:
    return ItineraryDay(day=day, stops=list(stops), **fields)


def daily_input(
    stops: list[RouteStop],
    day: int = 1,
    travel_date: date = date(2027, 1, 15),
    start_at: time = time(9, 0),
    end_by: time = time(21, 0),
    end_time_is_strict: bool = False,
    pace: str = "널널",
) -> DailyRouteInput:
    # 일정 시작·종료는 여행 날짜의 시각으로 받고, 넣을 끼니는 그 시각으로 정한다
    hotel = route_place("pid-hotel", "hotel", place_name="호텔")
    start, end = datetime.combine(travel_date, start_at), datetime.combine(travel_date, end_by)
    return DailyRouteInput(
        day=day,
        travel_date=travel_date,
        pace=pace,
        start_at=start,
        end_by=end,
        end_time_is_strict=end_time_is_strict,
        city_order=["오사카시"],
        start=hotel,
        stops=stops,
        end=hotel,
        meals=required_meals(start, end, end_time_is_strict, MEAL_MINUTES[pace]),
    )
