// 실행(AI가 장소·동선·시간표를 만드는 작업)의 진행 상태 확인. 여행 화면과 메인의 내 여행 카드가 함께 쓴다

import type { TripRun } from "../types";

// 실행 진행 상태를 다시 조회하는 간격(ms)
export const RUN_POLL_INTERVAL_MS = 3000;

// 순서를 기다리거나 만드는 중인 실행
export function isRunActive(run: TripRun): boolean {
  return run.status === "queued" || run.status === "running";
}
