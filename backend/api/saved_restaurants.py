"""여행의 찜한 식당 API: 식당 둘러보기에서 찜한 DB 식당 목록 읽기, 찜하기, 찜 해제.

찜은 여행 문서와 따로 저장한다(trip_saved_restaurants). 문서 revision과 상관없고, AI가 만드는 중에도 바꿀 수 있다.
"""

from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

router = APIRouter(tags=["saved-restaurants"])


class SavedRestaurants(BaseModel):
    restaurant_ids: list[str] = Field(description="찜한 DB 식당 ID(찜한 순서)")


def find_trip(request: Request, trip_id: UUID) -> None:
    """없는 여행이면 404."""
    if request.app.state.trips.get_trip(trip_id) is None:
        raise HTTPException(status_code=404, detail="여행을 찾을 수 없습니다.")


def saved_restaurants(request: Request, trip_id: UUID) -> SavedRestaurants:
    return SavedRestaurants(restaurant_ids=request.app.state.trips.list_saved_restaurants(trip_id))


@router.get("/trips/{trip_id}/saved-restaurants")
def list_saved_restaurants(trip_id: UUID, request: Request) -> SavedRestaurants:
    """여행에 찜한 식당을 찜한 순서로 돌려준다."""
    find_trip(request, trip_id)
    return saved_restaurants(request, trip_id)


@router.put("/trips/{trip_id}/saved-restaurants/{restaurant_id}")
def save_restaurant(trip_id: UUID, restaurant_id: int, request: Request) -> SavedRestaurants:
    """식당을 찜하고 찜한 식당 전체를 돌려준다. 이미 찜했으면 그대로다. 없는 식당은 404."""
    find_trip(request, trip_id)
    if not request.app.state.services.restaurants.fetch_restaurants([str(restaurant_id)]):
        raise HTTPException(status_code=404, detail="식당을 찾을 수 없습니다.")
    request.app.state.trips.save_restaurant(trip_id, restaurant_id)
    return saved_restaurants(request, trip_id)


@router.delete("/trips/{trip_id}/saved-restaurants/{restaurant_id}")
def unsave_restaurant(trip_id: UUID, restaurant_id: int, request: Request) -> SavedRestaurants:
    """찜을 해제하고 찜한 식당 전체를 돌려준다. 찜하지 않은 식당이면 그대로다."""
    find_trip(request, trip_id)
    request.app.state.trips.unsave_restaurant(trip_id, restaurant_id)
    return saved_restaurants(request, trip_id)
