"""음식점 API: 음식점 후보 조회(일정 화면의 식당 바꾸기와 주변 식당·카페·바), 식당 둘러보기, 일정 지도에 겹쳐 보는 식당,
일정 지도의 장소 검색 결과에서 식당 찾기, 메인 화면 후기.
"""

from datetime import date, time
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request

from backend.models.restaurants import (
    MapRestaurants,
    RegionRestaurants,
    RestaurantDetail,
    RestaurantMatches,
    RestaurantRegionCounts,
    RestaurantReviewSample,
)
from backend.models.routes import RestaurantCandidateGroup, RestaurantCandidateItem
from backend.rules import MAX_PLACE_MATCHES, MAX_RESTAURANT_RADIUS_M
from backend.services.restaurant_candidates import find_restaurant_candidates

router = APIRouter(tags=["restaurants"])

# 메인 화면 식당 섹션에 흘려 보여 주는 후기 수
REVIEW_SAMPLE_COUNT = 12


@router.get("/restaurant-candidates")
def list_restaurant_candidates(
    request: Request,
    latitude: Annotated[float, Query(ge=-90, le=90, description="기준 장소 위도")],
    longitude: Annotated[float, Query(ge=-180, le=180, description="기준 장소 경도")],
    radius_m: Annotated[int, Query(ge=1, le=MAX_RESTAURANT_RADIUS_M, description="검색 반경(m)")],
    group: Annotated[
        RestaurantCandidateGroup,
        Query(description="후보 묶음: 식사 후보(meal), 관광지의 주변 식당(restaurant), 주변 카페(cafe)"),
    ] = "meal",
    travel_date: Annotated[date | None, Query(description="그날 영업 구간을 계산할 여행 날짜")] = None,
    meal_start: Annotated[time | None, Query(description="식사 시작 시각")] = None,
    meal_minutes: Annotated[int | None, Query(gt=0, description="식사 소요 시간(분)")] = None,
) -> list[RestaurantCandidateItem]:
    """기준 장소 반경 안에서 후보 묶음에 드는 음식점을 거리순으로 돌려준다.

    여행 날짜를 주면 그날의 영업 구간을 채우고, 식사 시작 시각과 소요 시간까지 주면 음식점마다
    식사 시간 내내 영업(open)·영업시간 미확인(unknown)·식사 시간에 영업 안 함(closed)을 판정한다.
    음식점마다 게시글·후기 수와 카드 사진 주소(식당 둘러보기 목록과 같은 값)를 붙인다.
    """
    if (meal_start is None) != (meal_minutes is None):
        raise HTTPException(status_code=422, detail="식사 시작 시각과 소요 시간은 함께 보내야 합니다.")
    if meal_start is not None and travel_date is None:
        raise HTTPException(status_code=422, detail="식사 판정에는 여행 날짜가 필요합니다.")

    meal = None
    if meal_start is not None:
        start = meal_start.hour * 60 + meal_start.minute
        meal = (start, start + meal_minutes)

    services = request.app.state.services
    return find_restaurant_candidates(
        services.restaurants,
        latitude,
        longitude,
        radius_m,
        group,
        travel_date,
        meal,
        services.place_photos.public_url,
    )


@router.get("/restaurant-regions")
def get_restaurant_region_counts(request: Request) -> RestaurantRegionCounts:
    """식당 둘러보기 첫 화면과 메인 화면의 곳 수(큰 범위별·도도부현별·종류별). 영업 중이고 종류가 정해진 식당만 센다."""
    return request.app.state.services.restaurants.count_by_region()


@router.get("/restaurant-regions/{prefecture}")
def list_region_restaurants(request: Request, prefecture: str) -> RegionRestaurants:
    """여행의 식당 둘러보기: 그 도도부현(DB의 영어 이름)의 식당 목록. 식당이 없는 지역이면 비어 있다."""
    services = request.app.state.services
    return RegionRestaurants(
        restaurants=services.restaurants.list_region_restaurants(prefecture, services.place_photos.public_url)
    )


@router.get("/browse-restaurants")
def list_browse_restaurants(request: Request) -> RegionRestaurants:
    """식당 둘러보기 지도 화면: 전국 식당 목록. 지역을 바꿔도 다시 묻지 않게 한 번에 준다."""
    services = request.app.state.services
    return RegionRestaurants(
        restaurants=services.restaurants.list_region_restaurants(None, services.place_photos.public_url)
    )


@router.get("/restaurants")
def list_map_restaurants(request: Request) -> MapRestaurants:
    """일정 지도에 겹쳐 보는 전국 식당. 지도에 보이는 곳이면 도도부현과 상관없이 보여 주려고 한 번에 준다."""
    return MapRestaurants(restaurants=request.app.state.services.restaurants.list_map_restaurants())


@router.get("/restaurant-matches")
def list_restaurant_matches(
    request: Request,
    place_ids: Annotated[
        list[str], Query(alias="place_id", max_length=MAX_PLACE_MATCHES, description="검색 결과의 Google 장소 ID")
    ],
) -> RestaurantMatches:
    """일정 지도의 장소 검색 결과 중 DB에 있는 식당(식당 둘러보기에 나오는 식당)과 후기 수. DB에 없는 장소는 빠진다."""
    return RestaurantMatches(
        restaurants=request.app.state.services.restaurants.fetch_restaurants_by_place_ids(place_ids)
    )


@router.get("/restaurants/{restaurant_id}")
def get_restaurant_detail(request: Request, restaurant_id: int) -> RestaurantDetail:
    """식당 둘러보기의 식당 정보. 영업 중이 아니거나 종류가 정해지지 않은 식당은 찾을 수 없다고 응답한다.

    원문 게시글 주소는 원문 링크를 보여 주는 서버(설정 show_post_links)에서만 넣는다.
    """
    services = request.app.state.services
    detail = services.restaurants.get_restaurant_detail(restaurant_id, services.place_photos.public_url)
    if detail is None:
        raise HTTPException(status_code=404, detail="식당을 찾을 수 없습니다.")
    if request.app.state.show_post_links:
        return detail
    # 원문 링크를 보여 주지 않는 서버는 주소만 비운다(게시글 수는 그대로 센다)
    return detail.model_copy(update={"posts": [post.model_copy(update={"post_url": None}) for post in detail.posts]})


@router.get("/restaurant-review-samples")
def list_restaurant_review_samples(request: Request) -> list[RestaurantReviewSample]:
    """메인 화면 식당 섹션의 후기: 둘러보기 대상 식당의 만족·보통 후기를 식당마다 하나씩, 부를 때마다 무작위로 고른다.

    원문 게시글 주소는 원문 링크를 보여 주는 서버(설정 show_post_links)에서만 넣는다.
    """
    samples = request.app.state.services.restaurants.pick_review_samples(REVIEW_SAMPLE_COUNT)
    if request.app.state.show_post_links:
        return samples
    return [sample.model_copy(update={"post_url": None}) for sample in samples]
