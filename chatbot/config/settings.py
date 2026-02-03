from __future__ import annotations

from pydantic_settings import BaseSettings, SettingsConfigDict

class Settings(BaseSettings):
    """
    .env 파일로 환경변수 설정

    필수:
      - GOOGLE_MAPS_API_KEY
    선택:
      - GOOGLE_DEFAULT_LANGUAGE (default: 'ja')  -> API return의 언어
      - GOOGLE_DEFAULT_REGION (default: 'jp')
      - GOOGLE_PLACES_LIMIT (default: 5)  -> API return의 장소 후보 개수
    """
    model_config = SettingsConfigDict(env_file=".env", 
                                      env_file_encoding="utf-8",
                                      extra="ignore"  # .env에 다른 키 있어도 무시
                                      )

    GOOGLE_MAPS_API_KEY: str

    GOOGLE_DEFAULT_LANGUAGE: str = "ja"
    GOOGLE_DEFAULT_REGION: str = "jp"
    GOOGLE_PLACES_LIMIT: int = 5


def get_settings() -> Settings:
    return Settings()
