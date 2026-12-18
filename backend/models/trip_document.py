"""여행 문서와 실행 기록 모델.

- `TripDocument`: trips 한 행. 여행 입력과 일정, 조회한 영업시간, 시간표
- `TripRun`: trip_runs 한 행. 실행 한 번의 단계·날짜와 상태, 진행 일차
"""

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

# 실행하는 단계: A(장소 계획), B(동선), C(시간표)
RunStage = Literal["places", "routes", "schedule"]
RunStatus = Literal["queued", "running", "succeeded", "failed"]


class TripDocument(BaseModel):
    id: UUID = Field(description="여행 ID. 링크에 쓰는 추측할 수 없는 UUID")
    mode: Literal["ai", "manual"] = Field(description="AI 추천 일정(ai) 또는 직접 만드는 일정(manual)")
    revision: int = Field(ge=1, description="저장할 때마다 1씩 오르는 문서 버전")
    input: dict[str, Any] = Field(
        description="여행 입력. AI 일정은 TravelPlanningInput, 직접 일정은 ManualTripInput 형식",
    )
    itinerary: dict[str, Any] | None = Field(
        description="일정 문서(Itinerary). AI 일정은 A가 만들기 전까지 None이고, 직접 일정은 초안으로 시작한다",
    )
    opening_hours: dict[str, Any] = Field(
        description="Google에서 조회한 정규 영업시간(장소 ID별 regularOpeningHours 원본). 같은 여행에서 다시 조회하지 않으려고 남긴다",
    )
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
    days: list[int] | None = Field(description="B·C에서 계산할 일차. None이면 모든 일차")
    done_days: int | None = Field(description="B·C에서 끝난 일차 수")
    total_days: int | None = Field(description="B·C에서 이번 실행이 계산하는 일차 수")
    error: str | None = Field(description="실패 이유")
    base_revision: int = Field(description="실행을 만들 때의 문서 revision. 결과는 이 revision이 그대로일 때만 저장한다")
    charged: bool = Field(
        description=(
            "이 실행에 AI 사용권을 썼는지. 실패해서 돌려줬으면 False로 바뀐다"
            "(실패했는데 True면 오늘 무료 횟수를 다 써서 돌려주지 않은 실행). 시간표 실행은 사용권을 쓰지 않는다"
        ),
    )
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
