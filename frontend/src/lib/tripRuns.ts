// 실행(AI가 장소·동선·시간표를 만드는 작업)의 진행 상태 확인. 여행 화면과 메인의 내 여행 카드가 함께 쓴다

import type { TripRun } from "../types";
import { STAGE_TEXT } from "./tripStages";

// 실행 진행 상태를 다시 조회하는 간격(ms)
export const RUN_POLL_INTERVAL_MS = 3000;

// 순서를 기다리거나 만드는 중인 실행
export function isRunActive(run: TripRun): boolean {
  return run.status === "queued" || run.status === "running";
}

// 실행 중인 단계와 B·C의 진행 일차(예: "동선 계획 중 (2/3일)"). 탭 제목과 둘러보기의 위 줄에 쓴다
export function runDoingText(run: TripRun): string {
  if (run.status === "queued") {
    return "기다리는 중";
  }
  return `${STAGE_TEXT[run.stage].doing}${run.total_days ? ` (${run.done_days}/${run.total_days}일)` : ""}`;
}
