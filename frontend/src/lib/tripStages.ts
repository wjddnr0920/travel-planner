// 여행 단계(장소·동선·시간표)의 순서와 화면 문구

import type { RunStage, TripDocument } from "../types";

// 단계 순서. 단계 이름은 페이지 주소, 문서 결과 칼럼 이름과 같다
export const STAGES: RunStage[] = ["places", "routes", "schedule"];

// name과 doing은 브라우저 탭 제목에 넣는 말이다(doing은 실행 중일 때). done·view는 식당 둘러보기 중에 실행이 끝났을 때 위 줄의 글과 단추,
// back은 실행 중이 아닐 때 둘러보기에서 그 단계 페이지로 돌아가는 링크다
export const STAGE_TEXT: Record<
  RunStage,
  { name: string; tab: string; step: string; doing: string; running: string; failed: string; done: string; view: string; back: string }
> = {
  places: {
    name: "장소",
    tab: "① 장소",
    step: "장소 계획",
    doing: "장소 계획 중",
    running: "장소를 계획하고 있어요",
    failed: "장소를 계획하지 못했어요",
    done: "장소 계획이 끝났어요",
    view: "장소 보기",
    back: "장소로 돌아가기"
  },
  routes: {
    name: "동선",
    tab: "② 동선",
    step: "동선 계획",
    doing: "동선 계획 중",
    running: "동선을 짜고 있어요",
    failed: "동선을 짜지 못했어요",
    done: "동선을 다 만들었어요",
    view: "동선 보기",
    back: "동선으로 돌아가기"
  },
  schedule: {
    name: "시간표",
    tab: "③ 시간표",
    step: "시간표",
    doing: "시간표 만드는 중",
    running: "시간표를 만들고 있어요",
    failed: "시간표를 만들지 못했어요",
    done: "시간표를 다 만들었어요",
    view: "시간표 보기",
    back: "시간표로 돌아가기"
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
