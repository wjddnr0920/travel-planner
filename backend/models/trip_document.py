"""여행 문서와 실행 기록 모델.

- `TripDocument`: trips 한 행. 여행 입력과 A·B·C 결과
- `TripRun`: trip_runs 한 행. 실행 한 번의 단계·날짜와 상태, 진행 일차
- `trip_status`: 문서와 최근 실행으로 정하는 화면 상태(실행 중·확인 대기·실패·완료)
"""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

# 문서의 현재 단계와 실행 단계. 단계 이름은 결과를 저장하는 칼럼 이름과 같다
TripStage = Literal["input", "places", "routes", "schedule"]
RunStage = Literal["places", "routes", "schedule"]
RunStatus = Literal["queued", "running", "succeeded", "failed"]
# 화면 상태: 실행 중·확인 대기·실패·완료
TripStatus = Literal["running", "review", "failed", "done"]


class TripDocument(BaseModel):
    id: UUID = Field(description="여행 ID. 링크에 쓰는 추측할 수 없는 UUID")
    mode: Literal["ai", "manual"] = Field(description="AI 계획(ai) 또는 직접 일정 만들기(manual)")
    stage: TripStage = Field(
        description="문서의 현재 단계. 생성 직후 input이고, 단계 결과를 저장하거나 앞 단계를 고치면 그 단계가 된다",
    )
    revision: int = Field(ge=1, description="저장할 때마다 1씩 오르는 문서 버전")
    input: dict[str, Any] = Field(description="여행 입력")
    # 이번 단계에서는 A·B·C 결과를 그대로 저장한다. 편집용 형태는 4·5단계에서 정한다
    places: dict[str, Any] | None = Field(description="A(장소 계획) 결과")
    routes: dict[str, Any] | None = Field(description="B(동선 계획) 결과. 실패한 날 목록 포함")
    schedule: dict[str, Any] | None = Field(description="C(시간표) 결과. 실패한 날 목록 포함")
    created_at: datetime
    updated_at: datetime


class TripRun(BaseModel):
    id: UUID
    trip_id: UUID
    status: RunStatus = Field(
        description="대기·실행 중·완료·실패. 일부 날짜만 실패해도 실행이 끝나면 succeeded",
    )
    stage: RunStage = Field(description="실행하는 단계. 실행 한 번에 한 단계만 실행한다")
    days: list[int] | None = Field(description="B·C에서 다시 계산할 일차. None이면 모든 일차")
    done_days: int | None = Field(description="B·C에서 끝난 일차 수")
    total_days: int | None = Field(description="B·C에서 이번 실행이 계산하는 일차 수")
    error: str | None = Field(description="실패 이유")
    base_revision: int = Field(description="실행을 만들 때의 문서 revision. 결과는 이 revision이 그대로일 때만 저장한다")
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None


def trip_status(trip: TripDocument, run: TripRun) -> TripStatus:
    """화면 상태. 실패한 뒤 문서가 바뀌었으면(편집 저장 등) 그 실패는 지난 일이라 문서 단계로 정한다."""
    if run.status in ("queued", "running"):
        return "running"
    if run.status == "failed" and run.base_revision == trip.revision:
        return "failed"
    return "done" if trip.stage == "schedule" else "review"
