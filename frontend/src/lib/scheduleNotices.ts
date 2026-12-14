import type { TripScheduleBlock, TripScheduleNotice } from "../types";

// 공항 도착 마감(출국 2시간 전)보다 이만큼까지 늦는 것은 출국 1시간 30분 전에 닿는 것이라(분),
// 다른 날의 하루 끝 안내처럼 도착 카드 아래에만 가볍게 알린다
export const AIRPORT_DEADLINE_GRACE_MINUTES = 30;

// 그날 시간표의 공항 도착 마감 안내. 출국일에 마감보다 늦게 공항에 닿으면 서버가 그날 마지막 블록에 붙이고, 없으면 null
export function airportDeadlineNotice(blocks: TripScheduleBlock[]): TripScheduleNotice | null {
  return (
    blocks
      .flatMap((block) => (block.type === "wait" ? [] : (block.notices ?? [])))
      .find((notice) => notice.kind === "airport_deadline") ?? null
  );
}

// 비행기를 놓칠 수 있을 만큼(30분 넘게) 공항 도착 마감보다 늦은 날의 안내. 없으면 null.
// 블록 아래가 아니라 시간표 맨 위·그날 맨 위·내 여행 카드에 따로 보여 준다
export function missedAirportDeadline(blocks: TripScheduleBlock[]): TripScheduleNotice | null {
  const notice = airportDeadlineNotice(blocks);
  return notice && notice.over_minutes! > AIRPORT_DEADLINE_GRACE_MINUTES ? notice : null;
}
