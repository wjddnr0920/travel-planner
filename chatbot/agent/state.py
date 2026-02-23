from __future__ import annotations

from typing import Literal, TypedDict


TransportPreference = Literal["public_transit", "car", "mixed", "unknown"]
NextStep = Literal["recommend_places", "draft_travel_outline", "fill_place_branch"]


class TravelRequest(TypedDict):
    start_date: str
    end_date: str
    days: int
    destinations: list[str]
    transport_preference: TransportPreference
    places: list[str]
    accommodations: list[str]


class TravelPlanState(TypedDict, total=False):
    user_request_text: str

    travel_request: TravelRequest
    next_step: NextStep

    errors: list[str]
