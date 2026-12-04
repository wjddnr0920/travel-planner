"""음식점 반경 조회, 요일별 영업 상태·영업 구간 조회, 식당 둘러보기 조회.

반경·영업 조회의 반환 형식은 v5가 PostgREST로 받던 값과 같다. 음식점 ID와 영업 시각은 문자열이며,
영업 시각은 "HH:MM:SS" 형식이다. 요일 번호는 Google 기준(일요일=0)이다.
"""

from collections import defaultdict

from sqlalchemy import Engine, text

from backend.models.restaurants import RestaurantRegionCounts

# 반경 내 식사 후보(영업 중, 제외 업종 필터)를 거리순으로 반환하는 DB 함수
RESTAURANT_RPC_NAME = "find_meal_restaurants_within_radius"


class RestaurantRepository:
    def __init__(self, engine: Engine):
        self._engine = engine

    def find_meal_restaurants_within_radius(
        self,
        latitude: float,
        longitude: float,
        radius_m: float,
        excluded_labels: list[str],
    ) -> list[dict]:
        """기준 좌표 반경 안의 식사 후보 음식점을 거리순으로 반환한다."""
        # DB 함수와 같은 정렬(거리, 숫자 ID)을 명시
        query = text(
            f"""
            select restaurant_id, google_place_id, display_name, address, label,
                   distance_m, latitude, longitude
            from public.{RESTAURANT_RPC_NAME}(
                :latitude, :longitude, :radius_m, :excluded_labels
            )
            order by distance_m, restaurant_id::bigint
            """
        )
        params = {
            "latitude": latitude,
            "longitude": longitude,
            "radius_m": radius_m,
            "excluded_labels": list(excluded_labels),
        }
        with self._engine.connect() as conn:
            rows = conn.execute(query, params).mappings().all()

        return [dict(row) for row in rows]

    def fetch_restaurants(self, restaurant_ids: list[str]) -> list[dict]:
        """음식점 ID로 음식점을 읽는다(동선 편집에서 사용자가 고른 식당).

        반경 조회와 같은 칼럼(거리 제외)으로 돌려주며, 없는 ID와 좌표가 없는 음식점은 결과에서 빠진다.
        """
        if not restaurant_ids:
            return []

        query = text(
            """
            select r.restaurant_id::text as restaurant_id, r.google_place_id, r.display_name, r.address, r.label,
                   ST_Y(r.location::geometry) as latitude, ST_X(r.location::geometry) as longitude
            from public.restaurants r
            where r.restaurant_id = any(:restaurant_ids)
              and r.location is not null
            order by r.restaurant_id
            """
        )
        params = {"restaurant_ids": [int(item) for item in restaurant_ids]}
        with self._engine.connect() as conn:
            rows = conn.execute(query, params).mappings().all()

        return [dict(row) for row in rows]

    def fetch_business_day_statuses(
        self,
        restaurant_ids: list[str],
        day_of_week: int,
    ) -> dict[str, str]:
        """음식점별 해당 요일의 영업 상태(open, closed, unknown). 행이 없으면 결과에서 빠진다."""
        if not restaurant_ids:
            return {}

        query = text(
            """
            select restaurant_id, status
            from public.restaurant_business_days
            where restaurant_id = any(:restaurant_ids)
              and day_of_week = :day_of_week
            order by restaurant_id
            """
        )
        params = {
            "restaurant_ids": [int(item) for item in restaurant_ids],
            "day_of_week": day_of_week,
        }
        with self._engine.connect() as conn:
            rows = conn.execute(query, params).mappings().all()

        return {str(row["restaurant_id"]): row["status"] for row in rows}

    def fetch_opening_hours(
        self,
        restaurant_ids: list[str],
        days_of_week: list[int],
    ) -> dict[str, list[dict]]:
        """음식점별 지정 요일들의 영업 구간 행. 요일·시작 시각 순으로 정렬한다."""
        if not restaurant_ids:
            return {}

        query = text(
            """
            select restaurant_id, day_of_week, open_time, close_time, close_day_offset
            from public.restaurant_opening_hours
            where restaurant_id = any(:restaurant_ids)
              and day_of_week = any(:days_of_week)
            order by restaurant_id, day_of_week, open_time
            """
        )
        params = {
            "restaurant_ids": [int(item) for item in restaurant_ids],
            "days_of_week": list(days_of_week),
        }
        with self._engine.connect() as conn:
            rows = conn.execute(query, params).mappings().all()

        rows_by_id: dict[str, list[dict]] = defaultdict(list)
        for row in rows:
            restaurant_id = str(row["restaurant_id"])
            rows_by_id[restaurant_id].append(
                {
                    "restaurant_id": restaurant_id,
                    "day_of_week": row["day_of_week"],
                    # v5의 영업 구간 변환은 "HH:MM:SS" 문자열을 받음
                    "open_time": row["open_time"].isoformat(),
                    "close_time": row["close_time"].isoformat(),
                    "close_day_offset": row["close_day_offset"],
                }
            )

        return dict(rows_by_id)

    def count_by_region(self) -> RestaurantRegionCounts:
        """식당 둘러보기 대상(영업 중이고 종류가 정해진 식당)의 큰 범위별·도도부현별 곳 수."""
        # 종류가 정해지지 않은 식당(식당이 아닌 곳 등)은 종류 테이블과 이어지지 않아 빠진다
        query = text(
            """
            select r.prefecture, c.scope, count(*) as restaurant_count
            from public.restaurants r
            join public.restaurant_category_view v on v.restaurant_id = r.restaurant_id
            join public.restaurant_categories c on c.category_id = v.category_id
            where r.business_status = 'OPERATIONAL'
            group by r.prefecture, c.scope
            order by r.prefecture, c.scope
            """
        )
        with self._engine.connect() as conn:
            rows = conn.execute(query).mappings().all()

        scope_counts: dict[str, int] = defaultdict(int)
        prefecture_counts: dict[str, int] = defaultdict(int)
        for row in rows:
            scope_counts[row["scope"]] += row["restaurant_count"]
            prefecture_counts[row["prefecture"]] += row["restaurant_count"]

        return RestaurantRegionCounts(scope_counts=scope_counts, prefecture_counts=prefecture_counts)
