from __future__ import annotations

from typing import Any, Callable

from langchain_core.tools import tool
from pydantic import BaseModel, Field

from ..services.navitime.service import NavitimeService


class NavitimeRouteInput(BaseModel):
    start_lat: float = Field(..., description="Start latitude (e.g. 35.665251)")
    start_lng: float = Field(..., description="Start longitude (e.g. 139.712092)")
    goal_lat: float = Field(..., description="Goal latitude (e.g. 35.661971)")
    goal_lng: float = Field(..., description="Goal longitude (e.g. 139.703795)")
    start_time: str = Field(
        ...,
        description="Route search start time in ISO-like format (e.g. 2020-08-19T10:00:00)",
    )
    limit: int = Field(5, ge=1, description="Maximum number of candidate routes.")
    term: int = Field(1440, ge=1, description="Search window in minutes.")
    allow_walk_only: bool = Field(
        False,
        description="If false, keeps only routes that include at least one train/subway segment.",
    )


def build_navitime_tools(service: NavitimeService) -> dict[str, Callable[..., Any]]:
    @tool("navitime_search_transit_route", args_schema=NavitimeRouteInput)
    def navitime_search_transit_route(
        start_lat: float,
        start_lng: float,
        goal_lat: float,
        goal_lng: float,
        start_time: str,
        limit: int = 5,
        term: int = 1440,
        allow_walk_only: bool = False,
    ) -> dict[str, Any]:
        """
        NAVITIME Route API (RapidAPI) based transit route search using coordinates.
        """
        result = service.search_transit_route(
            start_lat=start_lat,
            start_lng=start_lng,
            goal_lat=goal_lat,
            goal_lng=goal_lng,
            start_time=start_time,
            limit=limit,
            term=term,
            allow_walk_only=allow_walk_only,
        )
        return result.model_dump()

    return {
        "navitime_search_transit_route": navitime_search_transit_route,
    }

