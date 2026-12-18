// 직접 일정 초안: 처음 저장하기 전의 직접 일정(지역·여행 기간·일정 문서). 서버에는 없고 이 탭에만 잠시 둔다(sessionStorage).
// 새로고침해도 남고 탭을 닫으면 사라진다. 처음 저장할 때(비회원은 로그인한 뒤) 그 내용으로 여행을 만들고 지운다

import type { TripItinerary, TripWithRun } from "../types";
import { emptyDay } from "./itinerary";
import { type TripPeriodEdits, toTripInput } from "./tripPeriod";

export interface TripDraft {
  prefecture: string;
  period: TripPeriodEdits;
  itinerary: TripItinerary;
}

// 초안을 저장한 뒤 이어서 할 동작: 일정 화면에 그대로(save), 시간표 만들기(schedule), AI 창(ai), 식당 찜(heart)
export type DraftContinuation =
  | { kind: "save" }
  | { kind: "schedule" }
  | { kind: "ai" }
  | { kind: "heart"; restaurantId: string };

// 비회원이 누르면 뜨는 로그인 창의 안내 한 줄
export const DRAFT_LOGIN_MESSAGES: Record<DraftContinuation["kind"], string> = {
  save: "로그인하면 이 일정을 내 여행에 저장해요.",
  schedule: "로그인하면 이 일정을 저장하고 시간표를 만들 수 있어요.",
  ai: "로그인하면 이 일정을 저장하고 AI로 동선을 최적화할 수 있어요.",
  heart: "로그인하면 이 일정을 저장하고 식당을 찜할 수 있어요."
};

// 초안 화면 주소의 여행 자리(/trips/new/plan)
export const DRAFT_TRIP_ID = "new";

// 초안의 모양을 바꾸면 이름도 바꿔, 예전 모양으로 남은 초안을 읽지 않는다
const DRAFT_KEY = "plate:trip-draft";
// 초안을 저장해 만든 여행 ID. 저장한 뒤 뒤로 가기로 초안 주소에 돌아오면 이 여행을 연다
const SAVED_DRAFT_KEY = "plate:manual-draft-trip";

const EMPTY_PERIOD: TripPeriodEdits = { dates: null, times: null, pace: null };

// 1일차 하나가 빈 일정. 날짜·숙소·공항은 일정 화면에서 정한다
function emptyItinerary(): TripItinerary {
  return {
    days: [emptyDay(1)],
    hotel: null,
    arrival_airport: null,
    departure_airport: null,
    ai_notes: null
  };
}

// 고른 지역으로 새 초안을 시작한다. 만들던 초안이 있으면 바꾼다
export function startTripDraft(prefecture: string) {
  sessionStorage.removeItem(SAVED_DRAFT_KEY);
  saveTripDraft({ prefecture, period: EMPTY_PERIOD, itinerary: emptyItinerary() });
}

export function readTripDraft(): TripDraft | null {
  const saved = sessionStorage.getItem(DRAFT_KEY);
  return saved === null ? null : (JSON.parse(saved) as TripDraft);
}

export function saveTripDraft(draft: TripDraft) {
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
}

// 초안을 저장해 여행을 만들었으면 초안은 지우고 그 여행 ID를 남긴다
export function finishTripDraft(tripId: string) {
  sessionStorage.removeItem(DRAFT_KEY);
  sessionStorage.setItem(SAVED_DRAFT_KEY, tripId);
}

export function readSavedDraftTripId(): string | null {
  return sessionStorage.getItem(SAVED_DRAFT_KEY);
}

// 여행 화면이 그리는 초안의 여행. 저장된 것이 없으므로 일정은 빈 문서이고, 초안의 내용은 일정 화면의 편집본으로 넘긴다
// (고친 것이 있으면 저장하지 않은 편집으로 보인다). 실행 기록이 없다
export function draftTripView(prefecture: string): TripWithRun {
  return {
    trip: {
      id: DRAFT_TRIP_ID,
      mode: "manual",
      stage: "plan",
      revision: 0,
      input: toTripInput(prefecture, EMPTY_PERIOD),
      itinerary: emptyItinerary(),
      ai_routed: false,
      schedule: null,
      created_at: "",
      updated_at: ""
    },
    run: null,
    status: "review",
    trip_days: null,
    changed_days: null
  };
}
