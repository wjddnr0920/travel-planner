// 여행의 단계 페이지(일정·시간표)와 실행(장소 계획·동선·시간표)의 화면 문구

import type { RunStage, TripDocument, TripPage } from "../types";
import { AI_ENABLED } from "./aiFeatures";

// 단계 페이지 순서. 이름은 페이지 주소와 같다
export const TRIP_PAGES: TripPage[] = ["plan", "schedule"];

// name은 브라우저 탭 제목, tab은 레일, back은 식당 둘러보기에서 그 페이지로 돌아가는 링크다
export const PAGE_TEXT: Record<TripPage, { name: string; tab: string; back: string }> = {
  plan: { name: "일정", tab: "① 일정", back: "일정으로 돌아가기" },
  schedule: { name: "시간표", tab: "② 시간표", back: "시간표로 돌아가기" }
};

// AI 일정이 만들어지는 순서. AI 기능이 아직 열리지 않았으면 시간표만 만든다
export const RUN_STAGES: RunStage[] = AI_ENABLED ? ["places", "routes", "schedule"] : ["schedule"];

// doing은 브라우저 탭 제목에 넣는 말이고, done·view는 식당 둘러보기 중에 실행이 끝났을 때 위 줄의 글과 단추다
export const RUN_TEXT: Record<
  RunStage,
  { step: string; doing: string; running: string; failed: string; done: string; view: string }
> = {
  places: {
    step: "장소 계획",
    doing: "장소 계획 중",
    running: "장소를 계획하고 있어요",
    failed: "장소를 계획하지 못했어요",
    done: "장소 계획이 끝났어요",
    view: "일정 보기"
  },
  routes: {
    step: "동선 최적화",
    doing: "동선 최적화 중",
    running: "동선을 짜고 있어요",
    failed: "동선을 짜지 못했어요",
    done: "동선을 다 만들었어요",
    view: "일정 보기"
  },
  schedule: {
    step: "시간표",
    doing: "시간표 만드는 중",
    running: "시간표를 만들고 있어요",
    failed: "시간표를 만들지 못했어요",
    done: "시간표를 다 만들었어요",
    view: "시간표 보기"
  }
};

// 여행을 열 때 보여 줄 페이지. 시간표를 만들었고 그 뒤로 일정을 고치지 않았으면 시간표다(만들지 못한 날이 있으면 거기서 다시 만든다)
export function currentPage(trip: TripDocument): TripPage {
  return trip.stage === "schedule" ? "schedule" : "plan";
}

// 여행을 만드는 흐름(장소 확인 → 동선 최적화 → 시간표 작성)에서 지금 차례인 단계(0부터). 시간표가 지금 일정 그대로면 모두 끝(3),
// 시간표를 만들었거나 AI로 동선을 최적화했으면 시간표 작성(2), 아니면 장소 확인(0)이다
export function currentFlowStep(trip: TripDocument): number {
  if (trip.stage === "schedule") {
    return 3;
  }
  return trip.schedule !== null || trip.ai_routed ? 2 : 0;
}

// 시간표는 만든 뒤에만 열 수 있다
export function canOpenPage(trip: TripDocument, page: TripPage): boolean {
  return page === "plan" || trip.schedule !== null;
}
