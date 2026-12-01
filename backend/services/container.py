"""외부 서비스 묶음.

노드는 그래프 실행 컨텍스트로 이 묶음을 받는다. 테스트에서는 같은 이름의 속성을 가진 가짜 서비스를 넣는다.
"""

from dataclasses import dataclass

from backend.config import Settings, get_settings
from backend.repositories.airports import AirportRepository
from backend.repositories.db import create_db_engine
from backend.repositories.restaurants import RestaurantRepository
from backend.services.google_places import GooglePlacesClient
from backend.services.llm import LlmFactory
from backend.services.transit import BrowserUseTransitProvider


@dataclass(frozen=True)
class Services:
    places: GooglePlacesClient
    llm: LlmFactory
    transit: BrowserUseTransitProvider
    airports: AirportRepository
    restaurants: RestaurantRepository


def build_services(settings: Settings | None = None) -> Services:
    """실제 외부 서비스로 묶음을 만든다. 필요한 키나 연결 정보가 없으면 여기서 오류가 난다."""
    settings = settings or get_settings()

    engine = create_db_engine(settings.database_url)
    llm = LlmFactory(settings.google_api_key)

    return Services(
        places=GooglePlacesClient(settings.google_maps_api_key),
        llm=llm,
        transit=BrowserUseTransitProvider(settings.browser_use_api_key, llm),
        airports=AirportRepository(engine),
        restaurants=RestaurantRepository(engine),
    )
