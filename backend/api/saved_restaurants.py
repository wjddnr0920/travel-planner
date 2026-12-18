"""여행의 찜한 식당 API: 식당 둘러보기에서 찜한 DB 식당 목록 읽기, 찜하기, 찜 해제.

로그인해야 쓸 수 있고(401), 여행 주인만 쓴다. 남의 여행은 없는 여행과 똑같이 404다.

찜은 여행 문서와 따로 저장한다(trip_saved_restaurants). 문서 revision과 상관없고, AI가 만드는 중에도 바꿀 수 있다.
목록은 일정 화면 찜한 식당의 카드와 일차에 넣을 식당·카페·바에 쓰도록 식당 정보와 사진을 함께 준다.
"""

from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from backend.api.auth import CurrentUser
from backend.models.restaurants import SavedRestaurant

router = APIRouter(tags=["saved-restaurants"])


class SavedRestaurants(BaseModel):
    restaurants: list[SavedRestaurant] = Field(
        description="찜한 식당(찜한 순서). 식당 둘러보기에 나오지 않게 된 식당(영업 종료 등)은 빠진다"
    )


def find_trip(request: Request, trip_id: UUID, owner_id: UUID) -> None:
    """없는 여행이나 남의 여행이면 404."""
    if not request.app.state.trips.owns_trip(trip_id, owner_id):
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")


def fetch_saved(request: Request, restaurant_ids: list[str]) -> list[SavedRestaurant]:
    services = request.app.state.services
    return services.restaurants.fetch_saved_restaurants(restaurant_ids, services.place_photos.public_url)


def saved_restaurants(request: Request, trip_id: UUID) -> SavedRestaurants:
    return SavedRestaurants(restaurants=fetch_saved(request, request.app.state.trips.list_saved_restaurants(trip_id)))


@router.get("/trips/{trip_id}/saved-restaurants")
def list_saved_restaurants(trip_id: UUID, user: CurrentUser, request: Request) -> SavedRestaurants:
    """여행에 찜한 식당을 찜한 순서로 돌려준다."""
    find_trip(request, trip_id, user.id)
    return saved_restaurants(request, trip_id)


@router.put("/trips/{trip_id}/saved-restaurants/{restaurant_id}")
def save_restaurant(trip_id: UUID, restaurant_id: int, user: CurrentUser, request: Request) -> SavedRestaurants:
    """식당을 찜하고 찜한 식당 전체를 돌려준다. 이미 찜했으면 그대로다. 식당 둘러보기에 나오지 않는 식당은 404."""
    find_trip(request, trip_id, user.id)
    if not fetch_saved(request, [str(restaurant_id)]):
        raise HTTPException(status_code=404, detail="식당을 찾을 수 없습니다.")
    request.app.state.trips.save_restaurant(trip_id, restaurant_id)
    return saved_restaurants(request, trip_id)


@router.delete("/trips/{trip_id}/saved-restaurants/{restaurant_id}")
def unsave_restaurant(trip_id: UUID, restaurant_id: int, user: CurrentUser, request: Request) -> SavedRestaurants:
    """찜을 해제하고 찜한 식당 전체를 돌려준다. 찜하지 않은 식당이면 그대로다."""
    find_trip(request, trip_id, user.id)
    request.app.state.trips.unsave_restaurant(trip_id, restaurant_id)
    return saved_restaurants(request, trip_id)
