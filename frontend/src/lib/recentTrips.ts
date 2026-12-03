// 이 브라우저에서 연 여행 목록. 로그인 없이 여행 링크(여행 ID)로 들어오는 구조라,
// 연 여행을 브라우저에 남겨 두고 메인 화면의 "내 여행"에서 다시 연다

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "travel-planner:recent-trips";
// 남겨 두는 여행 수. 넘으면 가장 오래 열지 않은 여행부터 목록에서 뺀다(여행 자체는 남는다)
const MAX_RECENT_TRIPS = 6;
const NO_TRIPS: string[] = [];

const listeners = new Set<() => void>();
// 저장된 문자열이 그대로면 같은 배열을 돌려준다. 읽을 때마다 새 배열이면 구독한 화면이 끝없이 다시 그려진다
let cachedRaw: string | null = null;
let cachedIds = NO_TRIPS;

// 최근에 연 순서대로 여행 ID를 읽는다. 브라우저 설정으로 저장소를 쓸 수 없으면 빈 목록이다
function readRecentTripIds(): string[] {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return NO_TRIPS;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedIds = raw ? (JSON.parse(raw) as string[]) : NO_TRIPS;
  }
  return cachedIds;
}

// 저장소를 쓸 수 없으면 남기지 않는다. 내 여행에 보이지 않을 뿐, 여행은 링크로 열 수 있다
function writeRecentTripIds(ids: string[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
  } catch {
    return;
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // 다른 탭에서 바꾼 목록도 반영한다
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

// 최근에 연 여행 ID 목록(최근 순). 목록이 바뀌면 다시 그린다
export function useRecentTripIds(): string[] {
  return useSyncExternalStore(subscribe, readRecentTripIds);
}

// 연 여행을 목록 맨 앞에 남긴다
export function recordRecentTrip(tripId: string) {
  writeRecentTripIds([tripId, ...readRecentTripIds().filter((id) => id !== tripId)].slice(0, MAX_RECENT_TRIPS));
}

// 목록에서만 뺀다. 여행은 지우지 않는다
export function removeRecentTrip(tripId: string) {
  writeRecentTripIds(readRecentTripIds().filter((id) => id !== tripId));
}
