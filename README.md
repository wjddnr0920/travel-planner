# Travel Planner

대중교통으로 일본을 자유여행하는 사람을 위한, 식당까지 고려한 여행 일정 계획 서비스입니다.

## 무엇을 하나

여행 지역(도도부현), 입출국 날짜·시각, 하루 활동 시간, 여행 페이스·스타일, 가고 싶은 곳, 숙소를 넣으면 일정을 세 단계로 만듭니다.

1. **장소**: 일차별 방문 도시와 관광지, 숙소와 입출국 공항을 정합니다.
2. **동선**: 하루의 관광 순서와 점심·저녁 위치를 정하고, 주변 음식점을 배정합니다.
3. **시간표**: 실제 대중교통 경로를 조회해 이동·관람·식사·여유 시간으로 된 일차별 시간표를 만들고, 영업 종료나 공항 도착 마감처럼 알아야 할 사실을 일정 항목에 안내합니다.

단계마다 결과를 확인하고 고칠 수 있습니다.

- 장소: 관광지 추가·삭제·다른 날로 옮기기, 일차 순서 바꾸기, 활동 입력, 숙소·공항 변경
- 동선: 방문 순서와 식사 위치 바꾸기, 지도에서 기준 장소 주변 식당을 보고 바꾸거나 직접 지정하기, 그날만 다시 최적화하기

AI 없이 지역만 고르고 장소와 주변 식당을 직접 채우는 "직접 일정 만들기"도 있습니다. 로그인 없이 여행 링크로 다시 열 수 있습니다.

## 어떻게 동작하나

```mermaid
flowchart LR
    input["여행 정보 입력"] --> A["A 장소 계획<br/>도시·관광지·숙소·공항"]
    A --> review1["① 장소 확인·편집"]
    review1 -->|확정| B["B 동선 계획<br/>관광 순서·식사 위치·식당<br/>(날짜별 병렬)"]
    B --> review2["② 동선 확인·편집"]
    review2 -->|확정| C["C 시간표<br/>대중교통 조회·시간표·안내<br/>(날짜별 병렬)"]
    C --> review3["③ 시간표 확인"]
```

세 단계는 각각 LangGraph 그래프(A·B·C)로 실행하고, 결과는 Supabase의 여행 문서에 저장합니다. 사용자가 단계 결과를 확인하고 확정하면 다음 그래프를 실행합니다. 앞 단계를 고친 뒤 다시 확정하면 바뀐 날만 다시 계산합니다.

- **A 장소 계획**: 여행 조건으로 일차별 방문 도시·순서와 숙박 권역을 정하고, 그 안에서 관광지와 활동, 숙소·공항을 고릅니다(Gemini). 고른 장소는 Google Places로 확인합니다.
- **B 동선 계획**: 날짜별로 병렬 실행합니다. 관광지 관람 시간(Gemini + Google 검색), 영업시간(Google Places), 주변 음식점 후보(Supabase)를 모은 뒤 Gemini가 관광 순서와 식사 위치를 정합니다. 마지막에 여행 전체를 보고 같은 식당이 되도록 겹치지 않게 음식점을 배정합니다.
- **C 시간표**: 날짜별로 병렬 실행합니다. 정해진 순서대로 Browser Use가 Google 지도에서 대중교통 경로를 조회하고(교통 캐시 사용), 그 결과로 시간표와 안내를 만듭니다.

## 기술 스택

| 영역 | 사용 기술 |
| --- | --- |
| 백엔드 | Python 3.12, FastAPI, LangGraph, LangChain, Pydantic, SQLAlchemy |
| LLM | Gemini(구조화 출력, Google 검색 연동) |
| 데이터 | Supabase(Postgres·PostGIS, Storage) |
| 외부 서비스 | Google Places API(New), Browser Use(Google 지도 대중교통 경로) |
| 프론트엔드 | React, TypeScript, Vite, Google Maps JavaScript API |
| 도구 | uv, pytest, LangSmith |

## 저장소 구조

```text
backend/
├── api/              # FastAPI(/api/v2): 여행 생성·조회·편집·확정, 공항, 식당 후보, 실행기
├── graphs/           # LangGraph 그래프 A(장소)·B(동선)·C(시간표)와 노드, 단계 실행
├── models/           # Pydantic 모델: 입력, 장소·동선·시간표 문서, LLM 출력
├── prompts/          # LLM 프롬프트
├── repositories/     # Supabase(Postgres): 여행·실행 기록, 공항, 음식점, 교통 캐시
├── services/         # Gemini, Google Places, Browser Use 교통 조회, 영업 구간, 식당 후보
├── config.py         # 환경 설정
└── rules.py          # 서비스 규칙 상수(식당 반경, 식사 시간대, 여유 시간 등)
frontend/             # React 화면: 여행 정보 입력, 장소·동선·시간표 페이지, 지도
supabase/migrations/  # 여행 문서·실행 기록·교통 캐시 테이블
tests/                # 단위 테스트(외부 서비스는 가짜)와 Supabase 통합 테스트
notebook/             # 리팩터링 전 원본 노트북(참고용)
```

## 실행해 보려면

Python 3.12와 [uv](https://docs.astral.sh/uv/), Node.js 20 이상, Supabase 프로젝트, Gemini·Google Maps Platform·Browser Use API 키가 필요합니다.

1. `.env.example`을 `.env`로, `frontend/.env.example`을 `frontend/.env`로 복사해 키를 채웁니다.
2. Supabase에 `supabase/migrations`의 테이블을 만듭니다. 공항·음식점 데이터와 지역 사진은 기존 Supabase 프로젝트에 있는 것을 씁니다.
3. 백엔드와 프론트엔드를 실행합니다.

```bash
uv sync
uv run uvicorn backend.api.app:app --port 8001 --env-file .env
```

```bash
cd frontend
npm install
npm run dev
```

http://localhost:5173 에서 열립니다. 개발 서버는 `/api/v2` 요청을 8001번 포트로 보냅니다.

> AI로 일정을 만들면 Gemini·Google Places·Browser Use 유료 호출이 생깁니다. 2박 3일 여행 하나에 Gemini 30번 안팎, Google Places 10~20번, Browser Use 15번 안팎이며, 관광지 수와 재시도에 따라 달라집니다.
