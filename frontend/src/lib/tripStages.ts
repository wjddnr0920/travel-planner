// 여행 단계(장소·동선·시간표)의 순서와 화면 문구

import type { RunStage, TripDocument } from "../types";

// 단계 순서. 단계 이름은 페이지 주소, 문서 결과 칼럼 이름과 같다
export const STAGES: RunStage[] = ["places", "routes", "schedule"];

// doing은 실행 중 브라우저 탭 제목 앞에 붙이는 말
export const STAGE_TEXT: Record<RunStage, { tab: string; step: string; doing: string; running: string; failed: string }> = {
  places: {
    tab: "① 장소",
    step: "장소 계획",
    doing: "장소 계획 중",
    running: "장소를 계획하고 있어요",
    failed: "장소를 계획하지 못했어요"
  },
  routes: {
    tab: "② 동선",
    step: "동선 계획",
    doing: "동선 계획 중",
    running: "동선을 짜고 있어요",
    failed: "동선을 짜지 못했어요"
  },
  schedule: {
    tab: "③ 시간표",
    step: "시간표",
    doing: "시간표 만드는 중",
    running: "시간표를 만들고 있어요",
    failed: "시간표를 만들지 못했어요"
  }
};

// 문서의 지금 단계 페이지. A가 끝나기 전(input)에는 장소 페이지에서 진행 상태를 보여 준다
export function currentStagePage(trip: TripDocument): RunStage {
  return trip.stage === "input" ? "places" : trip.stage;
}

// 단계 페이지를 열 수 있는지. 결과가 있는 단계와 문서의 지금 단계를 열 수 있고,
// 직접 일정은 동선 결과가 없어도 동선 페이지에서 직접 순서를 정한다
export function canOpenStage(trip: TripDocument, stage: RunStage): boolean {
  return stage === currentStagePage(trip) || trip[stage] !== null || (trip.mode === "manual" && stage === "routes");
}
