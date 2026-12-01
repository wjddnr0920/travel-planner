"""공항 목록 API(공항 선택 화면)."""

from fastapi import APIRouter, Request

from backend.models.places import AirportDirectoryItem

router = APIRouter(tags=["airports"])


@router.get("/airports")
def list_airports(request: Request) -> list[AirportDirectoryItem]:
    """공항 목록과 공항별 취항 항공사. 화면에서 검색·정렬한다."""
    return request.app.state.services.airports.list_directory()
