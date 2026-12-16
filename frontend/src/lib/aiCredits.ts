// AI 플래닝 남은 횟수. 로그인한 계정의 횟수를 서버에서 받아 두고, 머리글·상단 메뉴 칩과 AI 버튼이 함께 본다.
// 실패했을 때 쓸 수 있는 무료 횟수와 AI로 만들 수 있는 최대 일수도 함께 받아, 실패한 날 안내와 여행 정보 입력의 달력이 쓴다.
// 주기적으로 묻지 않고 로그인했을 때, AI 요청을 보낸 뒤, 실행이 실패로 끝났을 때(돌려받은 횟수), 탭이 다시 보일 때만 다시 받는다

import { useEffect, useSyncExternalStore } from "react";

import { getAiCredits } from "../api";
import type { AiCredits, TripDocument } from "../types";
import { useAuth } from "./auth";

// 칩에 마우스를 올리면 보여 주는 안내
export const AI_CREDITS_REFILL_HINT = "매일 0시에 3회까지 채워져요";
// 다 썼을 때 흐린 AI 버튼 대신 알리는 한 줄
export const AI_CREDITS_EMPTY_NOTICE = "오늘 AI 플래닝 횟수를 다 썼어요. 내일 3회가 채워져요.";

interface CreditsStore {
  // 횟수를 받는 계정. 로그인하지 않았으면 null
  userId: string | null;
  // 받은 횟수. 아직 받지 못했거나 받지 못했으면 null(칩을 숨기고 버튼도 막지 않는다. 횟수는 서버가 지킨다)
  credits: AiCredits | null;
}

let store: CreditsStore = { userId: null, credits: null };
// 먼저 보낸 요청의 응답이 늦게 와서 새 응답을 덮지 않게 요청마다 번호를 붙인다
let latestRequest = 0;
const listeners = new Set<() => void>();

function update(next: CreditsStore) {
  store = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// 지금 계정의 남은 횟수를 다시 받는다
export async function refreshAiCredits(): Promise<void> {
  const { userId } = store;
  if (userId === null) {
    return;
  }
  const request = ++latestRequest;
  let credits: AiCredits | null;
  try {
    credits = await getAiCredits();
  } catch {
    credits = null;
  }
  if (request === latestRequest && store.userId === userId) {
    update({ userId, credits });
  }
}

// 로그인한 계정이 바뀌면 그 계정의 횟수를 새로 받는다(로그아웃하면 비운다)
function follow(userId: string | null) {
  if (store.userId === userId) {
    return;
  }
  latestRequest += 1;
  update({ userId, credits: null });
  void refreshAiCredits();
}

// 다른 탭에서 썼거나 0시가 지나 채워졌을 수 있어 탭이 다시 보이면 다시 받는다
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void refreshAiCredits();
  }
});

// 로그인한 계정의 남은 횟수. 로그인하지 않았거나 아직 받지 못했으면 null
export function useAiCredits(): AiCredits | null {
  const auth = useAuth();
  const userId = auth.status === "signedIn" ? auth.user.id : null;
  const current = useSyncExternalStore(subscribe, () => store);
  useEffect(() => {
    follow(userId);
  }, [userId]);
  return current.userId === userId ? current.credits : null;
}

// 횟수를 쓰는 AI 버튼을 흐리게 둘지: 횟수를 세는 계정인데 남은 횟수가 0이면 흐리게 둔다
export function aiCreditsEmpty(credits: AiCredits | null): boolean {
  return credits !== null && !credits.unlimited && credits.balance === 0;
}

// 마지막 1회를 쓰는 버튼 옆에 미리 알리는 한 줄. next는 그 뒤에 남은 단계다(예: 동선을 만들면 "시간표는").
// 2회 이상 남았거나 횟수를 세지 않는 계정이면 없다
export function lastCreditNotice(credits: AiCredits | null, next: "동선은" | "시간표는"): string | null {
  return credits?.balance === 1 ? `남은 AI 플래닝 1회를 쓰면 ${next} 내일 만들 수 있어요.` : null;
}

// 실패한 날만 다시 만들 때 횟수를 쓰는지(서버와 같은 기준). 오늘 무료 횟수가 남아 있으면 쓰지 않는다
export function failedDaysUseCredit(credits: AiCredits | null): boolean {
  return credits !== null && !credits.unlimited && credits.free_left <= 0;
}

// 만들지 못한 날이 있을 때의 안내. 다시 만들면 횟수를 쓰는지 누르기 전에 알린다
export function failedDaysNotice(credits: AiCredits | null): string {
  const failed = "일정을 만들지 못한 날이 있어요.";
  if (credits === null || credits.unlimited) {
    return `${failed} 그날만 다시 만들 수 있어요.`;
  }
  if (!failedDaysUseCredit(credits)) {
    return `${failed} 오늘 무료로 ${credits.free_left}번 다시 만들 수 있어요.`;
  }
  return aiCreditsEmpty(credits) ? `${failed} 횟수를 다 써서 내일 만들 수 있어요.` : `${failed} 다시 만들면 AI 플래닝 1회를 써요.`;
}

// 동선이 실패해 시간표를 만들지 못한 날(서버와 같은 기준): 시간표 결과에 시간표도 실패 기록도 없는 날이다.
// 시간표를 처음 만들 때 이미 1회를 써서, 이 날만 만들면 횟수도 무료 횟수도 쓰지 않는다
export function missedScheduleDays({ routes, schedule }: TripDocument): number[] {
  if (!routes || !schedule) {
    return [];
  }
  const triedDays = [...schedule.daily_routes, ...schedule.failed_schedule_days].map((item) => item.day);
  return routes.daily_route_inputs.map((item) => item.day).filter((day) => !triedDays.includes(day));
}

// 단계 확정이 횟수를 쓰는지(서버와 같은 기준). 다음 단계 결과가 없으면(changedDays가 null) 모든 날을 만들어 쓰고,
// 바뀐 날이 없으면 다시 만들지 않고 넘어가 쓰지 않는다. 바뀐 날이 모두 실패한 날이면 오늘 무료 횟수를 다 썼을 때만 쓴다.
// 동선이 실패해 시간표를 만들지 못한 날(missedDays)만 만들면 쓰지 않고, 실패한 날과 섞이면 실패한 날처럼 본다.
// 저장하지 않은 편집이 있으면 저장해야 바뀐 날을 알 수 있어 쓰는 것으로 본다
export function confirmUsesCredit(
  credits: AiCredits | null,
  dirty: boolean,
  changedDays: number[] | null,
  failedDays: number[],
  missedDays: number[] = []
): boolean {
  if (
    dirty ||
    changedDays === null ||
    changedDays.some((day) => !failedDays.includes(day) && !missedDays.includes(day))
  ) {
    return true;
  }
  return changedDays.some((day) => failedDays.includes(day)) && failedDaysUseCredit(credits);
}
