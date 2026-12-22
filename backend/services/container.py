"""외부 서비스 묶음.

노드는 그래프 실행 컨텍스트로, API는 앱 상태로 이 묶음을 받는다. 테스트에서는 같은 이름의 속성을 가진 가짜 서비스를 넣는다.
"""

from dataclasses import dataclass

from sqlalchemy import Engine

from backend.config import Settings
from backend.repositories.airports import AirportRepository
from backend.repositories.place_opening_hours import PlaceOpeningHoursRepository
from backend.repositories.place_photos import PlacePhotoRepository
from backend.repositories.restaurants import RestaurantRepository
from backend.repositories.transit_cache import TransitCacheRepository
from backend.services.cached_transit import CachedTransitProvider
from backend.services.google_places import GooglePlacesClient
from backend.services.llm import LlmFactory
from backend.services.maps_transit import MapsTransitProvider
from backend.services.photo_storage import PhotoStorage
from backend.services.place_opening_hours import PlaceOpeningHoursService
from backend.services.place_photos import PlacePhotoService
from backend.services.stay_time import StayTimeResearcher
from backend.services.transit import AgentTransitProvider


@dataclass(frozen=True)
class Services:
    places: GooglePlacesClient
    llm: LlmFactory
    stay_time: StayTimeResearcher
    transit: CachedTransitProvider
    airports: AirportRepository
    restaurants: RestaurantRepository
    place_opening_hours: PlaceOpeningHoursService
    place_photos: PlacePhotoService


def build_services(settings: Settings, engine: Engine) -> Services:
    """실제 외부 서비스로 묶음을 만든다. 필요한 키가 없으면 여기서 오류가 난다.

    DB 연결은 여행 저장소와 같은 연결 풀을 쓰도록 밖에서 받는다.
    """
    llm = LlmFactory(settings.google_api_key)
    places = GooglePlacesClient(settings.google_maps_api_key)
    transit = (
        AgentTransitProvider(settings.browser_use_api_key, llm)
        if settings.transit_lookup == "agent"
        else MapsTransitProvider(settings.browser_use_api_key)
    )

    return Services(
        places=places,
        llm=llm,
        stay_time=StayTimeResearcher(settings.google_api_key),
        # 같은 구간·출발 일시의 실제 조회 결과는 교통 구간 캐시에서 다시 쓴다
        transit=CachedTransitProvider(transit, TransitCacheRepository(engine)),
        airports=AirportRepository(engine),
        restaurants=RestaurantRepository(engine),
        place_opening_hours=PlaceOpeningHoursService(places, PlaceOpeningHoursRepository(engine)),
        place_photos=PlacePhotoService(
            places,
            PhotoStorage(settings.supabase_url, settings.supabase_secret_key),
            PlacePhotoRepository(engine),
        ),
    )
