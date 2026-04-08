from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    """
    프로젝트 전역 설정을 한 곳에서 관리하기 위한 클래스

    - BaseSettings: 환경변수(.env 포함)에서 값을 읽음
    """

    # .env 파일을 읽을 수 있도록 설정
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    # 필수: Google Maps Platform API 키
    GOOGLE_MAPS_API_KEY: str

    # 기본 timeout (requests.post timeout)
    GOOGLE_TIMEOUT_SEC: int = 20

    # Places Text Search 기본 FieldMask
    # FieldMask: "응답에서 어떤 필드만 받을지"를 지정
    GOOGLE_PLACES_TEXT_FIELD_MASK: str = "places.id,places.displayName,places.formattedAddress,places.location"

    # Route Matrix 기본 FieldMask
    GOOGLE_ROUTE_MATRIX_FIELD_MASK: str = (
        "originIndex,destinationIndex,status,condition,distanceMeters,duration"
    )

    # RapidAPI의 NAVITIME Route
    # Draft Subgraph만 먼저 개발/실행할 때는 RAPIDAPI_KEY가 없어도 동작할 수 있도록 기본값을 둔다.
    RAPIDAPI_KEY: str = ""
    NAVITIME_RAPIDAPI_HOST: str = "navitime-route-totalnavi.p.rapidapi.com"
    NAVITIME_TIMEOUT_SEC: int = 20

def get_settings() -> Settings:
    """
    Settings 인스턴스를 생성해서 반환
    """
    return Settings()
