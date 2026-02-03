import os
import pytest

from chatbot.config.settings import get_settings
from chatbot.services.google_maps.client import get_googlemaps_client
from chatbot.services.google_maps.service import GoogleMapsService
from chatbot.domain.models import TravelMode
from tests.fixtures.japan_locations import TOKYO_STATION, TOKYO_STATION_PLACE_ID, SHINJUKU_STATION, SHINJUKU_STATION_PLACE_ID


pytestmark = pytest.mark.integration


def _has_key() -> bool:
    return bool(os.getenv("GOOGLE_MAPS_API_KEY"))


@pytest.mark.skipif(not _has_key(), reason="GOOGLE_MAPS_API_KEY not set")
def test_live_place_search_tokyo_station():
    s = get_settings()
    client = get_googlemaps_client(s.GOOGLE_MAPS_API_KEY)
    service = GoogleMapsService(
        client=client,
        default_language=s.GOOGLE_DEFAULT_LANGUAGE,
        region=s.GOOGLE_DEFAULT_REGION,
        places_limit=s.GOOGLE_PLACES_LIMIT,
    )
    results = service.search_place(TOKYO_STATION)
    print(results)
    assert len(results) == 1
    assert results[0].place_id


@pytest.mark.skipif(not _has_key(), reason="GOOGLE_MAPS_API_KEY not set")
def test_live_travel_time_tokyo_to_shinjuku_walk_drive():
    s = get_settings()
    client = get_googlemaps_client(s.GOOGLE_MAPS_API_KEY)
    service = GoogleMapsService(
        client=client,
        default_language=s.GOOGLE_DEFAULT_LANGUAGE,
        region=s.GOOGLE_DEFAULT_REGION,
        places_limit=s.GOOGLE_PLACES_LIMIT,
    )

    walk = service.get_travel_time(TOKYO_STATION_PLACE_ID, SHINJUKU_STATION_PLACE_ID, mode=TravelMode.walking)
    drive = service.get_travel_time(TOKYO_STATION_PLACE_ID, SHINJUKU_STATION_PLACE_ID, mode=TravelMode.driving)

    print("WALK:", walk.model_dump())
    print("DRIVE:", drive.model_dump())

    assert walk.duration_sec > 0 and walk.distance_m > 0
    assert drive.duration_sec > 0 and drive.distance_m > 0