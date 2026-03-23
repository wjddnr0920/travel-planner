from __future__ import annotations

import operator
from typing import Annotated, Any, Literal, TypedDict


TransportPreference = Literal["public_transit", "car", "mixed", "unknown"]
DayType = Literal["normal", "travel"]
Priority = Literal["must", "high", "normal", "optional"]


class TravelRequest(TypedDict):
    start_date: str
    end_date: str
    days: int
    destinations: list[str]
    transport_preference: TransportPreference
    places: list[str]
    accommodations: list[str]


class DayCalendarItem(TypedDict, total=False):
    day_index: int
    date: str
    day_type: DayType
    available_blocks: int
    arrival_window: str | None
    departure_window: str | None


class PlaceCandidate(TypedDict, total=False):
    name: str
    category: str
    priority: Priority
    block_cost: int
    area: str | None


class PlaceLookup(TypedDict, total=False):
    id: str
    latitude: float
    longitude: float
    display_name: str | None
    formatted_address: str | None


class OutlineDayItem(TypedDict, total=False):
    name: str
    category: str
    priority: Priority
    block_cost: int
    block_slots: list[str]


class OutlineDay(TypedDict, total=False):
    day_index: int
    date: str
    day_type: DayType
    available_blocks: int
    items: list[OutlineDayItem]
    activity_blocks: int


class DayJob(TypedDict, total=False):
    day_index: int
    date: str
    day_type: DayType
    available_blocks: int
    items: list[OutlineDayItem]
    activity_blocks: int


class DailyPlan(TypedDict, total=False):
    day_index: int
    date: str
    day_type: DayType
    summary: str
    timetable: list[dict[str, Any]]
    total_transit_min: int | None
    warnings: list[str]


class ToolLog(TypedDict, total=False):
    node: str
    tool: str
    query: str | None
    input: dict[str, Any] | str | None
    output_summary: dict[str, Any] | str | None
    error: str | None


class TravelPlanState(TypedDict, total=False):
    user_request_text: str

    travel_request: TravelRequest
    day_calendar: list[DayCalendarItem]
    attraction_candidates: list[PlaceCandidate]
    accommodation_candidates: list[str]

    place_lookup: dict[str, PlaceLookup]
    place_candidates: list[dict[str, Any]]
    route_matrix: dict[str, dict[str, dict[str, Any]]]

    outline_draft: dict[str, Any]
    block_usage_rate: float
    needs_place_fill: bool

    day_jobs: list[DayJob]
    day_job: DayJob
    daily_plans: Annotated[list[DailyPlan], operator.add]

    final_itinerary: dict[str, Any]
    final_response: str

    errors: Annotated[list[str], operator.add]
    tool_logs: Annotated[list[ToolLog], operator.add]
