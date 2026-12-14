import type { TripScheduleBlock, TripScheduleNotice } from "../types";

// 그날 시간표의 공항 도착 마감 안내. 출국일에 마감보다 늦게 공항에 닿으면 서버가 그날 마지막 블록에 붙이고, 없으면 null.
// 비행기를 놓칠 수 있는 사실이라 블록 아래가 아니라 시간표 맨 위·그날 맨 위·내 여행 카드에 따로 보여 준다
export function airportDeadlineNotice(blocks: TripScheduleBlock[]): TripScheduleNotice | null {
  return (
    blocks
      .flatMap((block) => (block.type === "wait" ? [] : (block.notices ?? [])))
      .find((notice) => notice.kind === "airport_deadline") ?? null
  );
}
