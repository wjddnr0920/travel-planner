"""음식점 반경 조회, 요일별 영업 상태·영업 구간 조회, 식당 둘러보기 조회, 찜한 식당 조회, 장소 ID로 식당 찾기,
메인 화면 후기 고르기, 후기 다듬기 대상 조회·저장.

반경·영업 조회의 반환 형식은 v5가 PostgREST로 받던 값과 같고, 반경 조회에는 음식 종류(category)를 더했다.
음식점 ID와 영업 시각은 문자열이며, 영업 시각은 "HH:MM:SS" 형식이다. 요일 번호는 Google 기준(일요일=0)이다.
식당 둘러보기 조회, 찜한 식당 조회와 음식점 후보의 게시글·후기 수 조회는 사진 표(place_photos)에 저장한 사진의 공개 주소를 함께 준다.
공개 주소는 사진 서비스가 만든다.
"""

from collections import defaultdict
from collections.abc import Callable

from sqlalchemy import Engine, text

from backend.models.place_photos import to_place_photo
from backend.models.restaurants import (
    MapRestaurant,
    MatchedRestaurant,
    RegionRestaurant,
    RestaurantDetail,
    RestaurantOpeningDay,
    RestaurantPost,
    RestaurantRegionCounts,
    RestaurantReviewSample,
    ReviewSource,
    SavedRestaurant,
)
from backend.models.routes import RestaurantCandidateGroup
from backend.rules import EXCLUDED_MEAL_BAR_LABELS

# 반경 내 영업 중인 음식점(제외 업종 필터)을 거리순으로 반환하는 DB 함수
RESTAURANT_RPC_NAME = "find_meal_restaurants_within_radius"

# 후보 묶음별 종류 조건(restaurant_categories의 큰 범위와 종류)과 DB 함수에 넘길 제외 업종 label.
# 종류가 없는 음식점(식당이 아닌 업종 등)은 종류 테이블과 이어지지 않아 어느 묶음에도 들지 않는다
CANDIDATE_GROUP_FILTERS: dict[RestaurantCandidateGroup, tuple[str, list[str]]] = {
    # 식사 후보: 식당·이자카야·바 범위에서 술 위주의 바 label을 뺀다
    "meal": ("c.scope in ('식당', '이자카야·바')", EXCLUDED_MEAL_BAR_LABELS),
    # 관광지의 주변 식당: 식당·이자카야·바 범위 전부(술 위주의 바도 넣는다)
    "restaurant": ("c.scope in ('식당', '이자카야·바')", []),
    # 관광지의 주변 카페: 카페·디저트 범위
    "cafe": ("c.scope = '카페·디저트'", []),
}

# 식당 둘러보기 대상(영업 중이고 종류가 정해진 식당)의 테이블. 조회마다 영업 중 조건(business_status)을 붙인다.
# 종류가 정해지지 않은 식당(식당이 아닌 곳 등)은 종류 테이블과 이어지지 않아 빠진다
BROWSE_TABLES = """
    public.restaurants r
    join public.restaurant_category_view v on v.restaurant_id = r.restaurant_id
    join public.restaurant_categories c on c.category_id = v.category_id
"""

MINUTES_PER_DAY = 24 * 60

# 식당 정보 조회에서 사진으로 묶어 보내는 사진 표의 칸
PHOTO_COLUMNS = ("small_path", "large_path", "author_name", "author_uri", "google_maps_uri")

# 식당별 게시글·후기 수, 평가별 후기 수와 카드 사진 경로. 음식점 표(r)에 아래 두 표를 이어 붙이고 식당과 사진 경로로 묶어 센다.
# 게시글 수에는 평가가 없는 글도 넣고, 후기 수와 평가별 수에는 평가가 있는 글만 넣는다. 식당 둘러보기 목록과 음식점 후보가 함께 쓴다
VISIT_STAT_COLUMNS = """
    count(vi.post_id) as post_count,
    count(*) filter (where vi.has_review) as review_count,
    count(*) filter (where vi.has_review and vi.sentiment = '만족') as satisfied_count,
    count(*) filter (where vi.has_review and vi.sentiment = '보통') as neutral_count,
    count(*) filter (where vi.has_review and vi.sentiment = '불만족') as dissatisfied_count,
    pp.small_path
"""
VISIT_STAT_JOINS = """
    left join public.place_photos pp on pp.place_id = r.google_place_id
    left join public.restaurant_visits vi on vi.restaurant_id = r.restaurant_id
"""


def sentiment_counts(row) -> dict[str, int]:
    """게시글 집계 행(VISIT_STAT_COLUMNS)의 평가별 후기 수."""
    return {"만족": row["satisfied_count"], "보통": row["neutral_count"], "불만족": row["dissatisfied_count"]}


class RestaurantRepository:
    def __init__(self, engine: Engine):
        self._engine = engine

    def find_restaurants_within_radius(
        self,
        latitude: float,
        longitude: float,
        radius_m: float,
        group: RestaurantCandidateGroup,
    ) -> list[dict]:
        """기준 좌표 반경 안에서 후보 묶음(식사 후보·주변 식당·주변 카페)에 드는 음식점을 거리순으로 반환한다."""
        condition, excluded_labels = CANDIDATE_GROUP_FILTERS[group]
        # DB 함수와 같은 정렬(거리, 숫자 ID)을 명시. 음식 종류는 지도 그림을 고르는 데 쓰며, 모든 후보에 종류가 있다
        query = text(
            f"""
            select f.restaurant_id, f.google_place_id, f.display_name, f.address, f.label, c.name as category,
                   f.distance_m, f.latitude, f.longitude
            from public.{RESTAURANT_RPC_NAME}(
                :latitude, :longitude, :radius_m, :excluded_labels
            ) f
            join public.restaurant_category_view v on v.restaurant_id = f.restaurant_id::bigint
            join public.restaurant_categories c on c.category_id = v.category_id
            where {condition}
            order by f.distance_m, f.restaurant_id::bigint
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
        """음식점 ID로 음식점을 읽는다(일정에 넣은 식당·카페·바).

        반경 조회와 같은 칼럼(거리 제외)으로 돌려주며, 없는 ID와 좌표가 없는 음식점은 결과에서 빠진다.
        """
        if not restaurant_ids:
            return []

        query = text(
            """
            select r.restaurant_id::text as restaurant_id, r.google_place_id, r.display_name, r.address, r.label,
                   c.name as category,
                   ST_Y(r.location::geometry) as latitude, ST_X(r.location::geometry) as longitude
            from public.restaurants r
            join public.restaurant_category_view v on v.restaurant_id = r.restaurant_id
            join public.restaurant_categories c on c.category_id = v.category_id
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
        """식당 둘러보기 대상(영업 중이고 종류가 정해진 식당)의 큰 범위별·도도부현별·음식 종류별 곳 수."""
        query = text(
            f"""
            select r.prefecture, c.scope, c.name as category, count(*) as restaurant_count
            from {BROWSE_TABLES}
            where r.business_status = 'OPERATIONAL'
            group by r.prefecture, c.scope, c.name
            order by r.prefecture, c.scope, c.name
            """
        )
        with self._engine.connect() as conn:
            rows = conn.execute(query).mappings().all()

        scope_counts: dict[str, int] = defaultdict(int)
        prefecture_counts: dict[str, int] = defaultdict(int)
        category_counts: dict[str, int] = defaultdict(int)
        for row in rows:
            scope_counts[row["scope"]] += row["restaurant_count"]
            prefecture_counts[row["prefecture"]] += row["restaurant_count"]
            category_counts[row["category"]] += row["restaurant_count"]

        return RestaurantRegionCounts(
            scope_counts=scope_counts,
            prefecture_counts=prefecture_counts,
            category_counts=category_counts,
        )

    def list_region_restaurants(self, prefecture: str | None, photo_url: Callable[[str], str]) -> list[RegionRestaurant]:
        """식당 둘러보기의 식당 목록. 도도부현(DB의 영어 이름)을 주면 그곳만, None이면 전국이다.

        게시글 수에는 평가가 없는 글도 넣고, 후기 수와 평가별 수에는 평가가 있는 글만 넣는다.
        사진은 작은 사진의 공개 주소(photo_url로 만든다)이고, 사진이 없는 식당은 None이다.
        """
        query = text(
            f"""
            select r.restaurant_id::text as restaurant_id, r.display_name as name, r.prefecture, r.city,
                   c.scope, c.name as category,
                   ST_Y(r.location::geometry) as latitude, ST_X(r.location::geometry) as longitude,
                   {VISIT_STAT_COLUMNS}
            from {BROWSE_TABLES}
            {VISIT_STAT_JOINS}
            where r.business_status = 'OPERATIONAL'
              {"" if prefecture is None else "and r.prefecture = :prefecture"}
            group by r.restaurant_id, c.scope, c.name, pp.small_path
            order by r.restaurant_id
            """
        )
        with self._engine.connect() as conn:
            rows = conn.execute(query, {"prefecture": prefecture}).mappings().all()

        return [
            RegionRestaurant(
                restaurant_id=row["restaurant_id"],
                name=row["name"],
                prefecture=row["prefecture"],
                city=row["city"],
                scope=row["scope"],
                category=row["category"],
                latitude=row["latitude"],
                longitude=row["longitude"],
                post_count=row["post_count"],
                review_count=row["review_count"],
                sentiment_counts=sentiment_counts(row),
                photo_url=photo_url(row["small_path"]) if row["small_path"] else None,
            )
            for row in rows
        ]

    def list_map_restaurants(self) -> list[MapRestaurant]:
        """일정 지도에 겹쳐 보는 전국 식당. 식당 둘러보기와 같은 식당(영업 중이고 종류가 정해진 곳)이다."""
        query = text(
            f"""
            select r.restaurant_id::text as restaurant_id, r.display_name as name, c.scope, c.name as category,
                   ST_Y(r.location::geometry) as latitude, ST_X(r.location::geometry) as longitude
            from {BROWSE_TABLES}
            where r.business_status = 'OPERATIONAL'
            order by r.restaurant_id
            """
        )
        with self._engine.connect() as conn:
            rows = conn.execute(query).mappings().all()

        return [MapRestaurant(**row) for row in rows]

    def fetch_visit_stats(self, restaurant_ids: list[str], photo_url: Callable[[str], str]) -> dict[str, dict]:
        """음식점 ID별 게시글·후기 수, 평가별 후기 수, 카드 사진 주소. 식당 둘러보기 목록과 같은 값이고 음식점 후보 조회가 쓴다.

        사진은 작은 사진의 공개 주소(photo_url로 만든다)이고, 사진이 없는 식당은 None이다. 없는 ID는 결과에서 빠진다.
        """
        if not restaurant_ids:
            return {}

        query = text(
            f"""
            select r.restaurant_id::text as restaurant_id, {VISIT_STAT_COLUMNS}
            from public.restaurants r
            {VISIT_STAT_JOINS}
            where r.restaurant_id = any(:restaurant_ids)
            group by r.restaurant_id, pp.small_path
            """
        )
        params = {"restaurant_ids": [int(item) for item in restaurant_ids]}
        with self._engine.connect() as conn:
            rows = conn.execute(query, params).mappings().all()

        return {
            row["restaurant_id"]: {
                "post_count": row["post_count"],
                "review_count": row["review_count"],
                "sentiment_counts": sentiment_counts(row),
                "photo_url": photo_url(row["small_path"]) if row["small_path"] else None,
            }
            for row in rows
        }

    def fetch_saved_restaurants(self, restaurant_ids: list[str], photo_url: Callable[[str], str]) -> list[SavedRestaurant]:
        """찜한 식당을 받은 ID 순서대로 읽는다(일정 화면의 찜한 식당).

        식당 둘러보기에 나오는 식당(영업 중이고 종류가 정해진 식당)만 돌려주고, 그 밖의 ID는 결과에서 빠진다.
        사진은 큰·작은 사진의 공개 주소(photo_url로 만든다)와 출처이고, 사진이 없는 식당은 None이다.
        """
        if not restaurant_ids:
            return []

        query = text(
            f"""
            select r.restaurant_id::text as restaurant_id, r.google_place_id, r.display_name as name, r.address,
                   c.scope, c.name as category,
                   ST_Y(r.location::geometry) as latitude, ST_X(r.location::geometry) as longitude,
                   pp.small_path, pp.large_path, pp.author_name, pp.author_uri, pp.google_maps_uri
            from {BROWSE_TABLES}
            left join public.place_photos pp on pp.place_id = r.google_place_id
            where r.business_status = 'OPERATIONAL'
              and r.restaurant_id = any(:restaurant_ids)
            """
        )
        params = {"restaurant_ids": [int(item) for item in restaurant_ids]}
        with self._engine.connect() as conn:
            rows = {row["restaurant_id"]: row for row in conn.execute(query, params).mappings().all()}

        return [
            SavedRestaurant(
                **{key: value for key, value in rows[restaurant_id].items() if key not in PHOTO_COLUMNS},
                photo=to_place_photo(rows[restaurant_id], photo_url),
            )
            for restaurant_id in restaurant_ids
            if restaurant_id in rows
        ]

    def fetch_restaurants_by_place_ids(self, place_ids: list[str]) -> list[MatchedRestaurant]:
        """Google 장소 ID로 식당 둘러보기에 나오는 식당을 찾는다(일정 지도의 장소 검색 결과). 순서는 정하지 않는다."""
        query = text(
            f"""
            select r.restaurant_id::text as restaurant_id, r.google_place_id, r.display_name as name, r.address,
                   c.scope, c.name as category,
                   ST_Y(r.location::geometry) as latitude, ST_X(r.location::geometry) as longitude,
                   count(*) filter (where vi.has_review) as review_count
            from {BROWSE_TABLES}
            left join public.restaurant_visits vi on vi.restaurant_id = r.restaurant_id
            where r.business_status = 'OPERATIONAL'
              and r.google_place_id = any(:place_ids)
            group by r.restaurant_id, c.category_id
            """
        )
        with self._engine.connect() as conn:
            rows = conn.execute(query, {"place_ids": place_ids}).mappings().all()

        return [MatchedRestaurant(**row) for row in rows]

    def get_restaurant_detail(self, restaurant_id: int, photo_url: Callable[[str], str]) -> RestaurantDetail | None:
        """식당 둘러보기의 식당 정보. 영업 중이 아니거나 종류가 정해지지 않은 식당이면 None이다.

        사진은 큰·작은 사진의 공개 주소(photo_url로 만든다)와 출처이고, 사진이 없는 식당은 None이다.
        """
        params = {"restaurant_id": restaurant_id}
        restaurant_query = text(
            f"""
            select r.restaurant_id::text as restaurant_id, r.google_place_id, r.display_name as name, r.prefecture,
                   c.scope, c.name as category, r.address, r.google_map_url,
                   ST_Y(r.location::geometry) as latitude, ST_X(r.location::geometry) as longitude,
                   pp.small_path, pp.large_path, pp.author_name, pp.author_uri, pp.google_maps_uri
            from {BROWSE_TABLES}
            left join public.place_photos pp on pp.place_id = r.google_place_id
            where r.business_status = 'OPERATIONAL'
              and r.restaurant_id = :restaurant_id
            """
        )
        # 영업하는 요일에만 영업 구간이 있다. 영업시간을 모르는 요일은 상태가 unknown이다
        day_query = text(
            """
            select day_of_week, status
            from public.restaurant_business_days
            where restaurant_id = :restaurant_id
            order by day_of_week
            """
        )
        hour_query = text(
            """
            select day_of_week, open_time, close_time, close_day_offset
            from public.restaurant_opening_hours
            where restaurant_id = :restaurant_id
            order by day_of_week, open_time
            """
        )
        # 게시글 ID는 커뮤니티의 글 번호라 클수록 최신 글이다. 후기 문장은 평가가 있는 글에만 있다
        post_query = text(
            """
            select p.post_url, vi.has_review, vi.sentiment, vi.review_text
            from public.restaurant_visits vi
            join public.community_posts p on p.post_id = vi.post_id
            where vi.restaurant_id = :restaurant_id
            order by vi.post_id::bigint desc
            """
        )
        with self._engine.connect() as conn:
            restaurant = conn.execute(restaurant_query, params).mappings().first()
            if restaurant is None:
                return None
            days = conn.execute(day_query, params).mappings().all()
            hours = conn.execute(hour_query, params).mappings().all()
            posts = conn.execute(post_query, params).mappings().all()

        intervals_by_day: dict[int, list[tuple[int, int]]] = defaultdict(list)
        for row in hours:
            start = row["open_time"].hour * 60 + row["open_time"].minute
            end = row["close_time"].hour * 60 + row["close_time"].minute + row["close_day_offset"] * MINUTES_PER_DAY
            intervals_by_day[row["day_of_week"]].append((start, end))

        return RestaurantDetail(
            **{key: value for key, value in restaurant.items() if key not in PHOTO_COLUMNS},
            photo=to_place_photo(restaurant, photo_url),
            opening_hours=[
                RestaurantOpeningDay(
                    day_of_week=row["day_of_week"],
                    status=row["status"],
                    intervals=intervals_by_day[row["day_of_week"]],
                )
                for row in days
            ],
            posts=[
                RestaurantPost(
                    post_url=row["post_url"],
                    sentiment=row["sentiment"] if row["has_review"] else None,
                    text=row["review_text"],
                )
                for row in posts
            ],
        )

    def pick_review_samples(self, limit: int) -> list[RestaurantReviewSample]:
        """메인 화면 식당 섹션의 후기. 둘러보기 대상 식당의 만족·보통 후기 중에서 식당마다 하나씩, 무작위로 고른다."""
        query = text(
            f"""
            select * from (
                select distinct on (r.restaurant_id)
                       r.restaurant_id::text as restaurant_id, r.display_name as name, r.prefecture,
                       c.name as category, vi.sentiment, vi.review_text as text, p.post_url
                from {BROWSE_TABLES}
                join public.restaurant_visits vi on vi.restaurant_id = r.restaurant_id
                join public.community_posts p on p.post_id = vi.post_id
                where r.business_status = 'OPERATIONAL'
                  and vi.has_review
                  and vi.review_text is not null
                  and vi.sentiment in ('만족', '보통')
                order by r.restaurant_id, random()
            ) picked
            order by random()
            limit :limit
            """
        )
        with self._engine.connect() as conn:
            rows = conn.execute(query, {"limit": limit}).mappings().all()

        return [RestaurantReviewSample(**row) for row in rows]

    def list_reviews_to_polish(self) -> list[ReviewSource]:
        """후기 문장(review_text)이 비어 있는 후기. 게시글 ID·음식점 ID 순이다.

        음식 종류는 둘러보기 대상인지와 상관없이 붙이고, 종류가 정해지지 않은 식당이면 None이다.
        """
        query = text(
            """
            select vi.post_id, vi.restaurant_id::text as restaurant_id, c.name as category,
                   vi.sentiment, vi.sentiment_evidence as evidence
            from public.restaurant_visits vi
            left join public.restaurant_category_view v on v.restaurant_id = vi.restaurant_id
            left join public.restaurant_categories c on c.category_id = v.category_id
            where vi.has_review
              and vi.review_text is null
            order by vi.post_id::bigint, vi.restaurant_id
            """
        )
        with self._engine.connect() as conn:
            rows = conn.execute(query).mappings().all()

        return [ReviewSource(**row) for row in rows]

    def save_review_texts(self, reviews: list[ReviewSource], texts: list[str]) -> None:
        """다듬은 후기 문장을 후기와 같은 순서로 받아 한 트랜잭션에 저장한다."""
        query = text(
            """
            update public.restaurant_visits
            set review_text = :review_text, updated_at = now()
            where post_id = :post_id
              and restaurant_id = :restaurant_id
            """
        )
        params = [
            {"post_id": review.post_id, "restaurant_id": int(review.restaurant_id), "review_text": review_text}
            for review, review_text in zip(reviews, texts)
        ]
        with self._engine.begin() as conn:
            conn.execute(query, params)
