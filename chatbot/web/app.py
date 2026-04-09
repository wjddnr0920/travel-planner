from __future__ import annotations

import logging
from typing import Any

from anyio import to_thread
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from chatbot.agent.graph import compile_draft_subgraph

load_dotenv()
logger = logging.getLogger(__name__)

# 그래프 컴파일 비용을 줄이기 위해 프로세스 시작 시 1회만 준비한다.
graph = compile_draft_subgraph()


class TripFormRequest(BaseModel):
    destination: str = Field(..., min_length=1, description="여행 지역")
    duration: str = Field(..., min_length=1, description="예: 2박3일")
    styles: list[str] = Field(default_factory=list, description="여행 스타일")
    pace: str = Field(..., min_length=1, description="예: 빼곡한 일정 선호")
    desired_places: list[str] = Field(default_factory=list, description="가고 싶은 장소")
    hotel: str | None = Field(default=None, description="숙소(선택)")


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


app = FastAPI(
    title="Travel Planner API",
    version="0.1.0",
    description="LangGraph 기반 여행 초안 생성 API",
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
        raise HTTPException(status_code=500, detail=f"일정 생성 중 서버 오류가 발생했습니다: {exc}") from exc

    if not isinstance(raw_result, dict):
        raise HTTPException(status_code=500, detail="agent 응답 형식이 올바르지 않습니다.")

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


def main() -> None:
    import uvicorn

    uvicorn.run("chatbot.web.app:app", host="0.0.0.0", port=8000, reload=True)


if __name__ == "__main__":
    main()
