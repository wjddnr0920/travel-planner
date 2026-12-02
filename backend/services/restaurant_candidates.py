"""음식점 후보 조회와 식사 판정. B(동선 계획)와 음식점 후보 조회 API가 함께 쓴다.

- `build_opening_intervals`: DB의 요일별 영업 상태·영업 구간을 여행 날짜 0시 기준 분 단위 영업 구간으로 바꾼다
- `load_restaurant_details`: 반경 조회 행을 음식점별 상세로 바꾸고 여행 날짜의 영업 구간을 채운다
- `judge_meal_fit`: 식사 시간 내내 영업하는지 판정한다. B의 자동 배정은 open인 식당만 쓴다
- `restaurant_distance_m`: 식사 기준 장소에서 음식점까지의 직선거리(동선 편집, 고른 식당 지키기)
- `find_restaurant_candidates`: 기준 좌표 반경 안의 식사 후보를 거리순으로 찾는다(후보 조회 API)
"""

from datetime import date

from backend.models.routes import MealFit, RestaurantCandidateItem, RestaurantDetails, RoutePlace
from backend.repositories.restaurants import RestaurantRepository
from backend.rules import EXCLUDED_RESTAURANT_LABELS
from backend.services.transit import straight_distance_km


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


def load_restaurant_details(
    restaurants: RestaurantRepository,
    rows: list[dict],
    travel_date: date | None,
) -> dict[str, RestaurantDetails]:
    """반경 조회 행을 음식점별 상세로 바꾼다.

    여러 기준 장소의 조회 행을 함께 받아도 되고, 같은 음식점은 하나로 합친다.
    여행 날짜를 주면 그날과 전날 요일의 영업 정보를 한 번에 읽어 그날의 영업 구간을 채우고,
    날짜를 정하지 않은 직접 일정처럼 날짜가 없으면 영업 구간을 미확인(None)으로 둔다.
    """
    details_by_id: dict[str, RestaurantDetails] = {}

    for row in rows:
        restaurant_id = str(row["restaurant_id"])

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

    if travel_date is None:
        return details_by_id

    # Google·DB: 일요일=0 / Python: 월요일=0
    google_weekday = (travel_date.weekday() + 1) % 7
    previous_weekday = (google_weekday - 1) % 7

    # 여행 날짜 요일 상태와 당일·전날 영업 구간 조회
    restaurant_ids = sorted(details_by_id, key=int)
    status_by_id = restaurants.fetch_business_day_statuses(
        restaurant_ids,
        google_weekday,
    )
    hour_rows_by_id = restaurants.fetch_opening_hours(
        restaurant_ids,
        [previous_weekday, google_weekday],
    )

    return {
        restaurant_id: details.model_copy(
            update={
                "opening_intervals": build_opening_intervals(
                    status_by_id.get(restaurant_id),
                    hour_rows_by_id.get(restaurant_id, []),
                    travel_date,
                ),
            }
        )
        for restaurant_id, details in details_by_id.items()
    }


def judge_meal_fit(
    opening_intervals: list[tuple[int, int]] | None,
    start_minute: float,
    end_minute: float,
) -> MealFit:
    """식사 시간(여행 날짜 0시 기준 분) 내내 영업하는 구간이 있으면 open, 영업시간 미확인이면 unknown, 아니면 closed."""
    if opening_intervals is None:
        return "unknown"

    if any(
        opened <= start_minute and end_minute <= closed
        for opened, closed in opening_intervals
    ):
        return "open"

    return "closed"


def restaurant_distance_m(anchor: RoutePlace, restaurant: RestaurantDetails) -> float:
    """식사 기준 장소에서 음식점까지의 직선거리(m)."""
    restaurant_place = RoutePlace(
        place_type="restaurant",
        place_name=restaurant.name,
        place_id=restaurant.google_place_id,
        latitude=restaurant.latitude,
        longitude=restaurant.longitude,
        address=restaurant.address,
    )
    return straight_distance_km(anchor, restaurant_place) * 1000


def find_restaurant_candidates(
    restaurants: RestaurantRepository,
    latitude: float,
    longitude: float,
    radius_m: float,
    travel_date: date | None,
    meal_minutes: tuple[float, float] | None,
) -> list[RestaurantCandidateItem]:
    """기준 좌표 반경 안의 식사 후보를 거리순으로 돌려준다. 제외 업종은 B와 같이 뺀다.

    meal_minutes는 식사 시작·종료(여행 날짜 0시 기준 분)이며, 주면 음식점마다 식사 판정을 붙인다.
    """
    rows = restaurants.find_meal_restaurants_within_radius(
        latitude,
        longitude,
        radius_m,
        EXCLUDED_RESTAURANT_LABELS,
    )
    details_by_id = load_restaurant_details(restaurants, rows, travel_date)

    items = []

    for row in rows:
        details = details_by_id[str(row["restaurant_id"])]
        items.append(
            RestaurantCandidateItem(
                restaurant=details,
                distance_m=row["distance_m"],
                meal_fit=(
                    None
                    if meal_minutes is None
                    else judge_meal_fit(details.opening_intervals, *meal_minutes)
                ),
            )
        )

    return items
