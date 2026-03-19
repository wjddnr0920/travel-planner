from typing import Any, Dict, List, Optional
from langchain.tools import tool

from chatbot.config.settings import get_settings
from chatbot.clients.http import HttpClient
from chatbot.clients.navitime_route_client import NavitimeRouteClient
from chatbot.domain.navitime import (
    NavitimeRouteTransitInput,
    NavitimeRouteTransitOutput,
    NavitimeRoute,
    NavitimeRouteSummary,
    NavitimeStep,
)


def _pick_fare_unit0(fare: Optional[Dict[str, Any]]) -> Optional[int]:
    if not fare:
        return None
    v = fare.get("unit_0")
    return int(v) if isinstance(v, (int, float)) else None


def _find_prev_point_name(sections: List[Dict[str, Any]], idx: int) -> Optional[str]:
    for j in range(idx - 1, -1, -1):
        if sections[j].get("type") == "point":
            return sections[j].get("name")
    return None


def _find_next_point_name(sections: List[Dict[str, Any]], idx: int) -> Optional[str]:
    for j in range(idx + 1, len(sections)):
        if sections[j].get("type") == "point":
            return sections[j].get("name")
    return None


@tool(
    "navitime_route_transit",
    args_schema=NavitimeRouteTransitInput,
)
def navitime_route_transit(
    start_lat: float,
    start_lon: float,
    goal_lat: float,
    goal_lon: float,
    start_time: str,
    limit: int = 5,
    term: int = 1440,
    datum: str = "wgs84",
    coord_unit: str = "degree",
    timeout_sec: int | None = None,
) -> Dict[str, Any]:
    """
    RapidAPI의 NAVITIME route_transit API로 대중교통 경로를 검색한다.

    Returns (정규화):
      {
        "routes": [
          {
            "summary": {
              "route_no": "1",
              "total_time_min": 15,
              "total_distance_m": 1086,
              "walk_distance_m": 1086,
              "transit_count": 0,
              "fare_yen": null,
              "fare_options": null
            },
            "steps": [
              {
                "move_type": "walk",
                "from_name": "start",
                "to_name": "goal",
                "line_name": "徒歩",
                "time_min": 15,
                "distance_m": 1086,
                "from_time": "...",
                "to_time": "...",
                "transport_name": null,
                "fare_yen": null,
                "raw": {...}
              }
            ]
          }
        ],
        "unit": {...},
        "raw": {...}
      }
    """

    settings = get_settings()

    http = HttpClient(timeout_sec=settings.NAVITIME_TIMEOUT_SEC)

    client = NavitimeRouteClient(
        rapidapi_key=settings.RAPIDAPI_KEY,
        rapidapi_host=settings.NAVITIME_RAPIDAPI_HOST,
        http=http,
    )

    raw = client.route_transit(
        start_lat=start_lat,
        start_lon=start_lon,
        goal_lat=goal_lat,
        goal_lon=goal_lon,
        start_time=start_time,
        datum=datum,
        term=term,
        limit=limit,
        coord_unit=coord_unit,
        timeout_sec=timeout_sec,
    )

    items = raw.get("items", []) or []
    routes_out: List[NavitimeRoute] = []

    for item in items:
        summary_raw = item.get("summary", {}) or {}
        move_raw = summary_raw.get("move", {}) or {}

        fare_raw = move_raw.get("fare")
        summary = NavitimeRouteSummary(
            route_no=summary_raw.get("no"),
            total_time_min=move_raw.get("time"),
            total_distance_m=move_raw.get("distance"),
            walk_distance_m=move_raw.get("walk_distance"),
            transit_count=move_raw.get("transit_count"),
            fare_yen=_pick_fare_unit0(fare_raw),
            fare_options=fare_raw,
        )

        sections = item.get("sections", []) or []
        steps: List[NavitimeStep] = []

        for idx, sec in enumerate(sections):
            if sec.get("type") != "move":
                continue

            move_type = sec.get("move")  # walk / local_train / ...
            transport = sec.get("transport") or {}
            seg_fare_yen = _pick_fare_unit0(transport.get("fare"))

            steps.append(
                NavitimeStep(
                    move_type=str(move_type) if move_type else "unknown",
                    from_name=_find_prev_point_name(sections, idx),
                    to_name=_find_next_point_name(sections, idx),
                    line_name=sec.get("line_name"),
                    time_min=sec.get("time"),
                    distance_m=sec.get("distance"),
                    from_time=sec.get("from_time"),
                    to_time=sec.get("to_time"),
                    transport_name=transport.get("name"),
                    fare_yen=seg_fare_yen,
                    raw=sec,
                )
            )

        routes_out.append(NavitimeRoute(summary=summary, steps=steps))

    out = NavitimeRouteTransitOutput(
        routes=routes_out,
        unit=raw.get("unit", {}) or {},
        raw=raw,
    )

    return out.model_dump()