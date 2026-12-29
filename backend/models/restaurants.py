"""식당 둘러보기 화면·메인 화면 후기의 응답 모델과 후기 다듬기 대상. 화면에는 영업 중이고 종류가 정해진 식당만 보여 준다."""

from typing import Literal

from pydantic import BaseModel, Field

from backend.models.place_photos import PlacePhoto

# 후기 평가
Sentiment = Literal["만족", "보통", "불만족"]


class RestaurantRegionCounts(BaseModel):
    """식당 둘러보기 첫 화면과 메인 화면 식당 섹션의 곳 수."""

    scope_counts: dict[str, int] = Field(description="큰 범위(식당, 이자카야·바, 카페·디저트)별 곳 수")
    prefecture_counts: dict[str, int] = Field(
        description="도도부현(DB의 영어 이름)별 곳 수. 식당이 없는 도도부현은 빠진다"
    )
    category_counts: dict[str, int] = Field(description="음식 종류별 곳 수. 식당이 없는 종류는 빠진다")


class RegionRestaurant(BaseModel):
    """식당 둘러보기 목록의 식당 하나."""

    restaurant_id: str = Field(description="음식점 ID")
    name: str = Field(description="음식점 이름")
    prefecture: str = Field(description="도도부현(DB의 영어 이름)")
    city: str | None = Field(description="도시(DB의 영어 이름). 도시를 모르는 곳은 null")
    scope: str = Field(description="큰 범위(식당, 이자카야·바, 카페·디저트)")
    category: str = Field(description="음식 종류")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    post_count: int = Field(description="이 식당이 나온 게시글 수. 평가가 없는 글도 센다")
    review_count: int = Field(description="평가가 있는 게시글(후기) 수")
    sentiment_counts: dict[Sentiment, int] = Field(description="평가별 후기 수")
    photo_url: str | None = Field(description="카드에 보여 줄 작은 사진(긴 쪽 480px) 주소. 사진이 없으면 null")


class RegionRestaurants(BaseModel):
    """식당 둘러보기의 식당 목록(전국 또는 도도부현 하나). 식당이 없는 지역이면 비어 있다."""

    restaurants: list[RegionRestaurant]


class MapRestaurant(BaseModel):
    """일정 지도에 겹쳐 보는 식당 하나. 지도에 찍고 거르는 데 필요한 것만 담는다."""

    restaurant_id: str = Field(description="음식점 ID")
    name: str = Field(description="음식점 이름")
    scope: str = Field(description="큰 범위(식당, 이자카야·바, 카페·디저트)")
    category: str = Field(description="음식 종류")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")


class MapRestaurants(BaseModel):
    """일정 지도에 겹쳐 보는 전국 식당. 지도에 보이는 곳이면 도도부현과 상관없이 보여 주려고 한 번에 준다."""

    restaurants: list[MapRestaurant]


class MatchedRestaurant(MapRestaurant):
    """일정 지도의 장소 검색 결과 중 DB에 있는 식당 하나. 지도에 찍고, 후기가 있는지 알리고, 일차에 넣는 데 쓴다."""

    google_place_id: str = Field(description="Google 장소 ID. 검색 결과와 이 식당을 잇고, 일정 문서의 장소 ID가 된다")
    address: str = Field(description="Google 지도 주소")
    review_count: int = Field(description="평가가 있는 게시글(후기) 수. 게시글만 있고 후기가 없으면 0")


class RestaurantMatches(BaseModel):
    """장소 ID로 찾은 DB 식당. DB에 없는 장소는 빠진다."""

    restaurants: list[MatchedRestaurant]


class RestaurantOpeningDay(BaseModel):
    """식당 정보의 요일 하나."""

    day_of_week: int = Field(ge=0, le=6, description="요일(Google 기준, 일요일=0)")
    status: Literal["open", "closed", "unknown"] = Field(description="영업, 휴무, 영업시간 미확인")
    intervals: list[tuple[int, int]] = Field(
        description="영업 구간(그 요일 0시 기준 시작 분, 끝 분). 자정을 넘기면 끝 분이 1,440보다 크다"
    )


class RestaurantPost(BaseModel):
    """식당이 나온 게시글 하나."""

    post_url: str | None = Field(description="원문 게시글 주소. 원문 링크를 보여 주지 않는 서버(배포용)에서는 null")
    sentiment: Sentiment | None = Field(description="평가. 평가가 없는 글은 null")
    text: str | None = Field(description="후기 문장. 평가가 없는 글은 null")


class RestaurantDetail(BaseModel):
    """식당 둘러보기의 식당 정보. 일정 화면 지도에서 식당을 눌렀을 때도 쓴다."""

    restaurant_id: str = Field(description="음식점 ID")
    google_place_id: str = Field(description="Google 장소 ID. 일정 화면에서 이 식당을 일차에 넣을 때 쓴다")
    name: str = Field(description="음식점 이름")
    prefecture: str = Field(description="도도부현(DB의 영어 이름)")
    scope: str = Field(description="큰 범위(식당, 이자카야·바, 카페·디저트)")
    category: str = Field(description="음식 종류")
    address: str = Field(description="Google 지도 주소")
    google_map_url: str = Field(description="Google 지도 링크")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    opening_hours: list[RestaurantOpeningDay] = Field(
        description="일요일부터 요일순. 영업시간을 모르는 요일은 상태가 unknown이고 영업 구간이 없다"
    )
    posts: list[RestaurantPost] = Field(description="이 식당이 나온 게시글. 최신 글이 먼저다")
    photo: PlacePhoto | None = Field(description="맨 위에 보여 줄 사진과 출처. 사진이 없으면 null")


class SavedRestaurant(BaseModel):
    """여행에 찜한 식당 하나. 일정 화면 찜한 식당의 카드와, 일차에 넣을 때 만드는 칸에 쓴다."""

    restaurant_id: str = Field(description="음식점 ID")
    google_place_id: str = Field(description="Google 장소 ID(일정 문서의 장소 ID가 된다)")
    name: str = Field(description="음식점 이름")
    address: str = Field(description="Google 지도 주소")
    scope: str = Field(description="큰 범위(식당, 이자카야·바, 카페·디저트)")
    category: str = Field(description="음식 종류")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    photo: PlacePhoto | None = Field(description="카드 사진과 출처. 사진이 없으면 null")


class RestaurantReviewSample(BaseModel):
    """메인 화면 식당 섹션에 흘려 보여 주는 후기 하나. 식당마다 하나다."""

    restaurant_id: str = Field(description="음식점 ID")
    name: str = Field(description="음식점 이름")
    prefecture: str = Field(description="도도부현(DB의 영어 이름)")
    category: str = Field(description="음식 종류")
    sentiment: Literal["만족", "보통"] = Field(description="평가. 메인 화면에는 불만족 후기를 보여 주지 않는다")
    text: str = Field(description="후기 문장")
    post_url: str | None = Field(description="원문 게시글 주소. 원문 링크를 보여 주지 않는 서버(배포용)에서는 null")


class ReviewSource(BaseModel):
    """후기 다듬기 대상인 후기 하나. 게시글과 식당 한 쌍마다 하나다."""

    post_id: str = Field(description="게시글 ID")
    restaurant_id: str = Field(description="음식점 ID")
    category: str | None = Field(description="음식 종류. 종류가 정해지지 않은 식당(폐업·식당 아님 등)은 null")
    sentiment: Sentiment = Field(description="평가")
    evidence: str = Field(description="게시글에서 식당 평가를 뽑아 둔 원문(sentiment_evidence)")
