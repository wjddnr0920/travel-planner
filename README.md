<p align="center">
  <img src=".github/images/plate.svg" alt="plate" width="260">
</p>

<p align="center">관광지와 음식점을 한 접시에</p>

plate는 대중교통으로 일본을 자유여행하는 한국인을 위한 여행 계획 프로젝트입니다. 여행할 지역과 날짜를 정하면 관광지와 근처 식당, 대중교통 이동을 담은 일차별 시간표를 만듭니다.

이름은 place(장소)와 ate(먹었다)를 합쳐 지었습니다. 한국인 여행자가 실제로 다녀온 식당을 모아, 관광지 주변의 식당과 후기를 보면서 일정을 만들 수 있습니다.

![plate 첫 화면](.github/images/main.webp)

## 주요 기능

- **관광지 근처 식당 찾기**: 한국인 여행자의 커뮤니티 게시글에 나온 일본 식당 2,500여 곳을 지도에서 지역과 음식 종류로 찾습니다. 다녀온 사람의 후기를 원문 게시글 링크와 함께 보여 주고, 일정에 넣은 관광지 주변 식당도 바로 볼 수 있습니다.
- **AI 동선 최적화**: 관람 시간과 영업시간, 주변 식당을 모아 하루의 방문 순서와 점심·저녁 위치를 정합니다. 여행 중 같은 식당은 되도록 겹치지 않게 배정합니다.
- **대중교통 소요 시간과 요금**: 정한 순서대로 Google 지도의 대중교통 경로를 조회해 구간마다 소요 시간과 요금, 길찾기 링크를 보여 줍니다.
- **일차별 시간표**: 이동·관람·식사를 이어 하루 시간표로 만들고, 영업 종료나 공항 도착 마감처럼 알아야 할 점을 함께 안내합니다.
- **AI 추천 일정과 직접 만드는 일정**: 장소부터 시간표까지 AI에게 맡기거나, 지역만 고르고 관광지와 식당을 직접 담습니다. 장소와 동선은 만든 뒤에도 고칠 수 있고, 고친 날만 다시 계산합니다.
- **내 여행**: 구글 계정으로 로그인하면 저장한 여행을 어느 기기에서든 다시 열 수 있습니다.

## 동작 방식

```mermaid
flowchart LR
    input["여행 정보 입력"] --> A["A 장소 계획<br/>도시·관광지·숙소·공항"]
    A --> review1["① 장소 확인·편집"]
    review1 -->|확정| B["B 동선 계획<br/>방문 순서·식사 위치·식당<br/>(날짜별 병렬)"]
    B --> review2["② 동선 확인·편집"]
    review2 -->|확정| C["C 시간표<br/>대중교통 조회·시간표·안내<br/>(날짜별 병렬)"]
    C --> review3["③ 시간표 확인"]
```

일정은 장소, 동선, 시간표 세 단계로 만들고, 단계마다 LangGraph 그래프를 하나씩 둡니다. 사용자가 결과를 확인하고 확정하면 다음 그래프를 실행하며, 결과는 Supabase의 여행 문서에 저장합니다.

- **A 장소 계획**: 입출국 공항, 일차별 방문 도시, 숙박 권역을 차례로 정한 뒤 관광지와 활동을 고릅니다(Gemini). 고른 관광지와 숙소는 Google Places에서 실제 장소로 찾습니다.
- **B 동선 계획**: 날짜별로 관람 시간(Gemini + Google 검색), 영업시간(Google Places), 주변 식당 후보(Supabase)를 모으고, Gemini가 방문 순서와 식사 위치를 정합니다. 마지막에 여행 전체를 보고 식당을 배정합니다.
- **C 시간표**: 날짜별로 대중교통 경로를 순서대로 조회해 시간표와 안내를 만듭니다. 경로는 Browser Use에서 빌린 브라우저로 Google 지도를 열어 코드로 읽고, 조회한 구간은 저장해 두고 7일 동안 다시 씁니다.

공항·도시·관광지·동선을 정하는 LLM 응답은 코드로 검증하고, 규칙에 어긋나면 오류를 붙여 다시 묻습니다. B와 C에서 하루가 실패해도 나머지 날은 그대로 두고, 실패한 날만 다시 만들 수 있습니다.

## 기술 스택

| 영역 | 사용 기술 |
| --- | --- |
| 백엔드 | Python 3.12, FastAPI, LangGraph, LangChain, Pydantic, SQLAlchemy |
| LLM | Gemini(구조화 출력, Google 검색 연동) |
| 데이터 | Supabase(Postgres·PostGIS, Storage) |
| 로그인 | Supabase Auth(구글 로그인) |
| 장소·교통 | Google Places API(New), Browser Use(빌린 브라우저), Chrome DevTools Protocol |
| 프론트엔드 | React, TypeScript, Vite, Google Maps JavaScript API |
| 도구 | uv, pytest, LangSmith |

## 저장소 구조

```text
backend/
├── api/              # FastAPI(/api/v2): 여행, 식당, 공항, 로그인 확인, AI 사용 횟수, 단계 실행기
├── graphs/           # LangGraph 그래프 A(장소)·B(동선)·C(시간표)와 노드
├── jobs/             # 직접 실행하는 데이터 작업(식당 후기 다듬기)
├── models/           # Pydantic 모델: 입력, 장소·동선·시간표 문서, LLM 출력
├── prompts/          # LLM 프롬프트
├── repositories/     # Supabase(Postgres): 여행·실행 기록, 식당, 공항, 장소 사진, 교통 캐시
├── services/         # Gemini, Google Places, 대중교통 조회, 영업 구간, 식당 후보, 장소 사진
├── config.py         # 환경 설정
└── rules.py          # 일정 계획 규칙 상수(식당 반경, 식사 시간대, 여유 시간 등)
frontend/             # React 화면: 첫 화면, 여행 정보 입력, 장소·동선·시간표, 식당 둘러보기, 내 여행
supabase/migrations/  # 테이블 정의: 여행, 실행 기록, 교통 캐시, 음식 종류, 장소 사진, 찜, AI 사용 횟수
tests/                # 단위 테스트(외부 서비스는 가짜)와 Supabase 통합 테스트
```

## 실행 방법

`.env.example`은 `.env`로, `frontend/.env.example`은 `frontend/.env`로 복사해 값을 채웁니다.

백엔드

```bash
uv sync
uv run uvicorn backend.api.app:app --port 8001 --env-file .env
```

프론트엔드

```bash
cd frontend
npm install
npm run dev
```
