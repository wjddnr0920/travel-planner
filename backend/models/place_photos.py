"""장소 사진: 사진 표(place_photos)의 행과 화면에 보낼 사진."""

from collections.abc import Callable, Mapping

from pydantic import BaseModel, Field


class PlacePhotoRecord(BaseModel):
    """사진 표의 한 행. 사진이 없거나 받을 수 없는 장소는 경로와 출처가 없다."""

    place_id: str = Field(description="Google 장소 ID")
    small_path: str | None = Field(default=None, description="버킷 안 작은 사진(긴 쪽 480px) 경로")
    large_path: str | None = Field(default=None, description="버킷 안 큰 사진(긴 쪽 1000px) 경로")
    author_name: str | None = Field(default=None, description="사진을 찍은 사람(Google 표시 이름)")
    author_uri: str | None = Field(default=None, description="찍은 사람 프로필 링크")
    google_maps_uri: str | None = Field(default=None, description="사진 원본을 보는 Google 지도 링크")


class PlacePhoto(BaseModel):
    """화면에 보여 줄 장소 사진과 출처."""

    small_url: str = Field(description="카드에 보여 줄 작은 사진(긴 쪽 480px) 주소")
    large_url: str = Field(description="식당 정보·크게 보기 창에 보여 줄 큰 사진(긴 쪽 1000px) 주소")
    author_name: str | None = Field(description="사진을 찍은 사람(Google 표시 이름)")
    author_uri: str | None = Field(description="찍은 사람 프로필 링크")
    google_maps_uri: str | None = Field(description="사진 원본을 보는 Google 지도 링크")


class TripPhotos(BaseModel):
    """여행 화면 카드의 장소 사진."""

    photos: dict[str, PlacePhoto | None] = Field(
        description="장소 ID별 사진. 사진이 없거나 아직 받지 못한 장소는 null",
    )


def to_place_photo(row: Mapping, public_url: Callable[[str], str]) -> PlacePhoto | None:
    """사진 표의 행(경로·출처 칸)을 화면에 보낼 사진으로 바꾼다. 사진이 없는 장소는 None."""
    if row["small_path"] is None:
        return None
    return PlacePhoto(
        small_url=public_url(row["small_path"]),
        large_url=public_url(row["large_path"]),
        author_name=row["author_name"],
        author_uri=row["author_uri"],
        google_maps_uri=row["google_maps_uri"],
    )
