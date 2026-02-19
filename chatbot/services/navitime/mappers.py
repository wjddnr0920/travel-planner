from __future__ import annotations

from typing import Any

from ...domain.models import (
    NavitimeCoord,
    NavitimeRoute,
    NavitimeSearchResult,
    NavitimeSection,
)


def _safe_int(value: Any) -> int | None:
    try:
        if value is None:
            return None
        return int(value)
    except (TypeError, ValueError):
        return None


def _map_coord(raw_coord: dict[str, Any] | None) -> NavitimeCoord | None:
    if not isinstance(raw_coord, dict):
        return None
    lat = raw_coord.get("lat")
    lon = raw_coord.get("lon")
    if lat is None or lon is None:
        return None
    try:
        return NavitimeCoord(lat=float(lat), lon=float(lon))
    except (TypeError, ValueError):
        return None


def is_train_or_subway_move(move: str | None) -> bool:
    if not move:
        return False
    move_lower = move.lower()
    return "train" in move_lower or "subway" in move_lower


def extract_summary_fare_yen(summary_move: dict[str, Any]) -> int | None:
    fare_value = summary_move.get("fare")
    if isinstance(fare_value, int):
        return fare_value

    if not isinstance(fare_value, dict):
        return None

    fares: list[int] = []
    for value in fare_value.values():
        parsed = _safe_int(value)
        if parsed is not None and parsed >= 0:
            fares.append(parsed)

    if not fares:
        return None
    return min(fares)


def map_navitime_section(section: dict[str, Any]) -> NavitimeSection:
    transport = section.get("transport") or {}
    company = transport.get("company") or {}
    return NavitimeSection(
        type=str(section.get("type", "")),
        name=section.get("name"),
        move=section.get("move"),
        line_name=section.get("line_name"),
        from_time=section.get("from_time"),
        to_time=section.get("to_time"),
        time_min=_safe_int(section.get("time")),
        distance_m=_safe_int(section.get("distance")),
        node_id=section.get("node_id"),
        gateway=section.get("gateway"),
        coord=_map_coord(section.get("coord")),
        transport_name=transport.get("name"),
        transport_company=company.get("name"),
    )


def map_navitime_item(item: dict[str, Any]) -> NavitimeRoute:
    section_dicts = item.get("sections") or []
    sections = [
        map_navitime_section(section)
        for section in section_dicts
        if isinstance(section, dict)
    ]

    summary = item.get("summary") or {}
    summary_move = summary.get("move") or {}

    move_sections = [section for section in sections if section.type == "move"]
    total_time = _safe_int(summary_move.get("time"))
    if total_time is None:
        total_time = sum(section.time_min or 0 for section in move_sections)

    total_distance = _safe_int(summary_move.get("distance"))
    if total_distance is None:
        total_distance = sum(section.distance_m or 0 for section in move_sections)

    walk_distance = _safe_int(summary_move.get("walk_distance"))
    if walk_distance is None:
        walk_distance = sum(
            section.distance_m or 0
            for section in move_sections
            if (section.move or "").lower() == "walk"
        )

    has_train_or_subway = any(is_train_or_subway_move(section.move) for section in move_sections)

    return NavitimeRoute(
        no=summary.get("no"),
        total_time_min=total_time,
        total_distance_m=total_distance,
        walk_distance_m=walk_distance,
        transit_count=_safe_int(summary_move.get("transit_count")),
        fare_yen=extract_summary_fare_yen(summary_move),
        from_time=summary_move.get("from_time"),
        to_time=summary_move.get("to_time"),
        has_train_or_subway=has_train_or_subway,
        sections=sections,
    )


def map_navitime_response(
    payload: dict[str, Any],
    start: str,
    goal: str,
    query_start_time: str | None,
) -> NavitimeSearchResult:
    if not isinstance(payload, dict):
        raise ValueError("NAVITIME response must be dict.")

    unit = payload.get("unit") or {}
    items = payload.get("items") or []
    routes = [map_navitime_item(item) for item in items if isinstance(item, dict)]

    return NavitimeSearchResult(
        start=start,
        goal=goal,
        query_start_time=query_start_time,
        currency=unit.get("currency", "JPY"),
        unit_time=unit.get("time", "minute"),
        unit_distance=unit.get("distance", "metre"),
        routes=routes,
    )
