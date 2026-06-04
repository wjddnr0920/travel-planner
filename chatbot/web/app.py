from __future__ import annotations

import logging
import os
import urllib.parse
from functools import lru_cache
from typing import Any

from anyio import to_thread
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError

from chatbot.agent.graph import compile_draft_subgraph

load_dotenv()
logger = logging.getLogger(__name__)

# Prepare once to avoid rebuilding graph for every request.
graph = compile_draft_subgraph()


@lru_cache(maxsize=1)
def get_db_engine() -> Engine | None:
    database_url = os.getenv("DATABASE_URL", "").strip()
    if not database_url:
        return None
    return create_engine(database_url, pool_pre_ping=True, future=True)


class TripFormRequest(BaseModel):
    destination: str = Field(..., min_length=1, description="Trip destination")
    duration: str = Field(..., min_length=1, description="Trip duration (for example, 3 nights 4 days)")
    styles: list[str] = Field(default_factory=list, description="Trip style preferences")
    pace: str = Field(..., min_length=1, description="Trip pace")
    desired_places: list[str] = Field(default_factory=list, description="Places user wants to visit")
    hotel: str | None = Field(default=None, description="Optional hotel name")


class DraftPlanResponse(BaseModel):
    status: str
    failed_node: str | None = None
    errors: list[str] = Field(default_factory=list)
    trip_spec: dict[str, Any] | None = None
    draft_plan: dict[str, Any] | None = None
    day_routes: list[dict[str, Any]] = Field(default_factory=list)
    optimized_day_routes: list[dict[str, Any]] = Field(default_factory=list)
    place_registry: dict[str, dict[str, Any]] = Field(default_factory=dict)
    matrix_minutes_by_day: dict[int, Any] = Field(default_factory=dict)


class CommunityPlaceMarker(BaseModel):
    google_place_id: str
    display_name: str
    lat: float
    lng: float
    address: str
    prefecture: str | None = None
    label: str | None = None
    google_map_url: str
    image: str | None = None
    image_url: str | None = None


class AirportSummary(BaseModel):
    airport_code: str
    airport_name: str
    prefecture: str | None = None
    service_area: str | None = None
    google_place_id: str | None = None
    lat: float | None = None
    lng: float | None = None
    address: str | None = None
    airlines: list[str] = Field(default_factory=list)


def fetch_community_places(
    min_lat: float | None,
    max_lat: float | None,
    min_lng: float | None,
    max_lng: float | None,
    limit: int,
    center_lat: float | None,
    center_lng: float | None,
    radius_m: float | None,
) -> list[CommunityPlaceMarker]:
    engine = get_db_engine()
    if engine is None:
        raise RuntimeError("DATABASE_URL is not configured.")

    query = text(
        """
        WITH normalized_places AS (
          SELECT
            r.google_place_id,
            r.display_name,
            CASE
              WHEN r.lat::text ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN r.lat::double precision
              ELSE NULL
            END AS lat,
            CASE
              WHEN r.lng::text ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN r.lng::double precision
              ELSE NULL
            END AS lng,
            r.address,
            r.prefecture,
            r.label,
            r.google_map_url,
            r.image,
            r.update_date
          FROM restaurants r
        )
        SELECT
          p.google_place_id,
          p.display_name,
          p.lat,
          p.lng,
          p.address,
          p.prefecture,
          p.label,
          p.google_map_url,
          p.image
        FROM normalized_places p
        WHERE p.lat IS NOT NULL
          AND p.lng IS NOT NULL
          AND (:min_lat IS NULL OR p.lat >= :min_lat)
          AND (:max_lat IS NULL OR p.lat <= :max_lat)
          AND (:min_lng IS NULL OR p.lng >= :min_lng)
          AND (:max_lng IS NULL OR p.lng <= :max_lng)
          AND (
            :center_lat IS NULL
            OR :center_lng IS NULL
            OR :radius_m IS NULL
            OR ST_DWithin(
              ST_SetSRID(ST_MakePoint(p.lng, p.lat), 4326)::geography,
              ST_SetSRID(ST_MakePoint(:center_lng, :center_lat), 4326)::geography,
              :radius_m
            )
          )
        ORDER BY p.update_date DESC
        LIMIT :limit
        """
    )

    params = {
        "min_lat": min_lat,
        "max_lat": max_lat,
        "min_lng": min_lng,
        "max_lng": max_lng,
        "limit": limit,
        "center_lat": center_lat,
        "center_lng": center_lng,
        "radius_m": radius_m,
    }

    with engine.connect() as conn:
        rows = conn.execute(query, params).mappings().all()

    places: list[CommunityPlaceMarker] = []
    for row in rows:
        item = dict(row)
        item["image_url"] = build_supabase_storage_url(item.get("image"))
        places.append(CommunityPlaceMarker.model_validate(item))
    return places


def build_supabase_storage_url(image_path: Any) -> str | None:
    if not isinstance(image_path, str):
        return None

    normalized_image_path = image_path.strip().lstrip("/")
    if not normalized_image_path:
        return None
    if normalized_image_path.startswith(("http://", "https://")):
        return normalized_image_path

    supabase_url = os.getenv("SUPABASE_URL", "").strip().strip('"').strip("'").rstrip("/")
    bucket = os.getenv("SUPABASE_STORAGE_BUCKET", "").strip().strip('"').strip("'")
    if not supabase_url or not bucket:
        return None

    encoded_bucket = urllib.parse.quote(bucket, safe="")
    encoded_path = urllib.parse.quote(normalized_image_path, safe="/")
    return f"{supabase_url}/storage/v1/object/public/{encoded_bucket}/{encoded_path}"


def fetch_airports(q: str | None, limit: int) -> list[AirportSummary]:
    engine = get_db_engine()
    if engine is None:
        raise RuntimeError("DATABASE_URL is not configured.")

    search_text = (q or "").strip() or None
    params = {
        "q": search_text,
        "q_like": f"%{search_text}%" if search_text else None,
        "q_prefix": f"{search_text}%" if search_text else None,
        "limit": limit,
    }
    query = text(
        """
        SELECT
          a.airport_code,
          a.airport_name,
          a.prefecture,
          a.service_area,
          a.google_place_id,
          a.lat,
          a.lng,
          a.address,
          COALESCE(
            array_remove(
              array_agg(DISTINCT aa.airline_name) FILTER (
                WHERE aa.status IN ('active', 'scheduled')
              ),
              NULL
            ),
            ARRAY[]::text[]
          ) AS airlines
        FROM airports a
        LEFT JOIN airport_airlines aa
          ON aa.airport_code = a.airport_code
        WHERE (
          :q IS NULL
          OR a.airport_code ILIKE :q_like
          OR a.airport_name ILIKE :q_like
          OR COALESCE(a.service_area, '') ILIKE :q_like
          OR COALESCE(a.prefecture, '') ILIKE :q_like
        )
        GROUP BY
          a.airport_code,
          a.airport_name,
          a.prefecture,
          a.service_area,
          a.google_place_id,
          a.lat,
          a.lng,
          a.address
        ORDER BY
          CASE
            WHEN :q IS NOT NULL AND a.airport_code ILIKE :q_prefix THEN 0
            WHEN :q IS NOT NULL AND a.airport_name ILIKE :q_prefix THEN 1
            ELSE 2
          END,
          a.service_area NULLS LAST,
          a.airport_code
        LIMIT :limit
        """
    )

    with engine.connect() as conn:
        rows = conn.execute(query, params).mappings().all()

    return [AirportSummary.model_validate(dict(row)) for row in rows]


app = FastAPI(
    title="Travel Planner API",
    version="0.1.0",
    description="LangGraph-based trip draft API",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/api/trips/draft", response_model=DraftPlanResponse)
async def create_draft_trip(payload: TripFormRequest) -> DraftPlanResponse:
    try:
        raw_result = await to_thread.run_sync(graph.invoke, {"trip_form": payload.model_dump()})
    except Exception as exc:  # noqa: BLE001
        logger.exception("Draft planning failed")
        raise HTTPException(status_code=500, detail=f"Draft planning failed: {exc}") from exc

    if not isinstance(raw_result, dict):
        raise HTTPException(status_code=500, detail="Unexpected agent response format.")

    result = jsonable_encoder(raw_result)
    return DraftPlanResponse(
        status=str(result.get("status") or "failed"),
        failed_node=result.get("failed_node"),
        errors=list(result.get("errors") or []),
        trip_spec=result.get("trip_spec"),
        draft_plan=result.get("draft_plan"),
        day_routes=list(result.get("day_routes") or []),
        optimized_day_routes=list(result.get("optimized_day_routes") or []),
        place_registry=dict(result.get("place_registry") or {}),
        matrix_minutes_by_day=dict(result.get("matrix_minutes_by_day") or {}),
    )


@app.get("/api/community/places", response_model=list[CommunityPlaceMarker])
async def list_community_places(
    min_lat: float | None = Query(default=None, ge=-90, le=90),
    max_lat: float | None = Query(default=None, ge=-90, le=90),
    min_lng: float | None = Query(default=None, ge=-180, le=180),
    max_lng: float | None = Query(default=None, ge=-180, le=180),
    center_lat: float | None = Query(default=None, ge=-90, le=90),
    center_lng: float | None = Query(default=None, ge=-180, le=180),
    radius_m: float | None = Query(default=None, ge=1, le=20000000),
    limit: int = Query(default=300, ge=1, le=1000),
) -> list[CommunityPlaceMarker]:
    if min_lat is not None and max_lat is not None and min_lat > max_lat:
        raise HTTPException(status_code=400, detail="min_lat must be <= max_lat")
    if min_lng is not None and max_lng is not None and min_lng > max_lng:
        raise HTTPException(status_code=400, detail="min_lng must be <= max_lng")
    has_center = center_lat is not None or center_lng is not None or radius_m is not None
    if has_center and (center_lat is None or center_lng is None or radius_m is None):
        raise HTTPException(status_code=400, detail="center_lat, center_lng, and radius_m must be provided together")

    try:
        return await to_thread.run_sync(
            fetch_community_places,
            min_lat,
            max_lat,
            min_lng,
            max_lng,
            limit,
            center_lat,
            center_lng,
            radius_m,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        logger.exception("Failed to query community places")
        raise HTTPException(status_code=500, detail=f"Failed to query community places: {exc}") from exc


@app.get("/api/airports", response_model=list[AirportSummary])
async def list_airports(
    q: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=300, ge=1, le=1000),
) -> list[AirportSummary]:
    try:
        return await to_thread.run_sync(fetch_airports, q, limit)
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except SQLAlchemyError as exc:
        logger.exception("Failed to query airports")
        raise HTTPException(status_code=500, detail=f"Failed to query airports: {exc}") from exc


def main() -> None:
    import uvicorn

    uvicorn.run("chatbot.web.app:app", host="0.0.0.0", port=8000, reload=True)


if __name__ == "__main__":
    main()
