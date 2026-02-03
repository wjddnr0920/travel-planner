from __future__ import annotations

import googlemaps


def get_googlemaps_client(api_key: str) -> googlemaps.Client:
    if not api_key or not api_key.strip():
        raise ValueError("GOOGLE_MAPS_API_KEY is missing.")
    return googlemaps.Client(key=api_key)
