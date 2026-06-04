## Travel Planner

현재 구조는 다음과 같습니다.

- 백엔드: `FastAPI` (`chatbot/web/app.py`)
- 에이전트: `LangGraph` (`chatbot/agent/*`)
- 프론트엔드: `React + Vite` (`frontend/*`)

## 1) 사전 준비

- Python 3.10+
- Node.js 20+
- `.env` 파일에 최소한 `OPENAI_API_KEY`, `GOOGLE_MAPS_API_KEY`, `DATABASE_URL` 설정
- `frontend/.env` 파일에 `VITE_GOOGLE_MAPS_API_KEY` 설정 (프론트 지도/장소 사진/평점 렌더링용)

`.env` 템플릿은 `.env.example`을 참고하세요.

## 2) 백엔드 실행

```powershell
uv sync
uv run python -m chatbot.web.app
```

실행 후 헬스체크:

```powershell
curl http://localhost:8000/health
```

## 3) 프론트엔드 실행

```powershell
cd frontend
npm install
npm run dev
```

브라우저에서 `http://localhost:5173` 접속.

## 4) 사용 흐름

1. 메인 히어로 섹션 아래 `여행 기본 정보` 입력
2. `일정 초안 생성` 버튼 클릭
3. 오른쪽 `일정 계획 및 수정` 보드에서 일자별 장소 순서 수정
4. `수정 내용 기반으로 다시 최적화` 버튼으로 재생성

## API

- `GET /health`
- `POST /api/trips/draft`
- `GET /api/community/places`

`GET /api/community/places` 예시:

```powershell
curl "http://localhost:8000/api/community/places?min_lat=34&max_lat=36&min_lng=135&max_lng=137&limit=200"
```

요청 예시:

```json
{
  "destination": "오사카",
  "duration": "3박4일",
  "styles": ["유명 관광지는 필수"],
  "pace": "빼곡한 일정 선호",
  "desired_places": ["오사카성", "도톤보리"],
  "hotel": "KOKO HOTEL Osaka Namba Sennichimae"
}
```
