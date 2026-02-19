from __future__ import annotations

from ...domain.models import NavitimeError, NavitimeSearchResult
from .client import NavitimeClient
from .mappers import map_navitime_response


class NavitimeService:
    def __init__(self, client: NavitimeClient) -> None:
        self._client = client

    @staticmethod
    def _coord_to_string(lat: float, lng: float) -> str:
        return f"{float(lat)},{float(lng)}"

    def search_transit_route(
        self,
        start_lat: float,
        start_lng: float,
        goal_lat: float,
        goal_lng: float,
        start_time: str,
        limit: int = 5,
        term: int = 1440,
        allow_walk_only: bool = False,
    ) -> NavitimeSearchResult:
        if not start_time or not start_time.strip():
            raise ValueError("start_time is required for NAVITIME route search.")
        if limit < 1:
            raise ValueError("limit must be >= 1.")
        if term < 1:
            raise ValueError("term must be >= 1.")

        start = self._coord_to_string(start_lat, start_lng)
        goal = self._coord_to_string(goal_lat, goal_lng)

        payload = self._client.route_transit(
            start=start,
            goal=goal,
            start_time=start_time,
            limit=limit,
            term=term,
            datum="wgs84",
            coord_unit="degree",
        )

        result = map_navitime_response(
            payload=payload,
            start=start,
            goal=goal,
            query_start_time=start_time,
        )

        if not allow_walk_only:
            result.routes = [route for route in result.routes if route.has_train_or_subway]

        if not result.routes:
            raise NavitimeError("No NAVITIME routes available for the requested constraints.")

        return result
