"""장소 사진 표(place_photos) 읽기·쓰기."""

from sqlalchemy import Engine, text

from backend.models.place_photos import PlacePhotoRecord


class PlacePhotoRepository:
    def __init__(self, engine: Engine):
        self._engine = engine

    def find(self, place_ids: list[str]) -> dict[str, PlacePhotoRecord]:
        """장소 ID별로 사진 표에 있는 행. 표에 없는 장소는 빠진다."""
        query = text(
            """
            select place_id, small_path, large_path, author_name, author_uri, google_maps_uri
            from public.place_photos
            where place_id = any(:place_ids)
            """
        )
        with self._engine.connect() as conn:
            rows = conn.execute(query, {"place_ids": place_ids}).mappings().all()

        return {row["place_id"]: PlacePhotoRecord(**row) for row in rows}

    def save(self, record: PlacePhotoRecord) -> None:
        """행을 넣는다. 다른 요청이 먼저 넣은 장소는 그대로 둔다."""
        query = text(
            """
            insert into public.place_photos
                (place_id, small_path, large_path, author_name, author_uri, google_maps_uri)
            values (:place_id, :small_path, :large_path, :author_name, :author_uri, :google_maps_uri)
            on conflict (place_id) do nothing
            """
        )
        with self._engine.begin() as conn:
            conn.execute(query, record.model_dump())
