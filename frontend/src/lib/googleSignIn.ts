// 구글 로그인은 같은 화면에서 구글로 넘어갔다가 돌아온다. 서버가 구글과 로그인을 확인하고, 화면은 그 결과로 Supabase에 로그인한다.
// 넘어가면 이 화면이 사라지므로, 돌아와 이어서 할 일과 입력하던 여행 정보를 이 탭에 적어 둔다(sessionStorage)

import type { DraftContinuation } from "./tripDraft";

// 로그인하고 돌아와 이어서 할 일: 보던 화면으로 돌아오기만(stay), 직접 일정 초안에서 누른 저장하는 동작(draft),
// AI 추천 일정의 입력 화면으로 가기(details)·입력한 그대로 만들기(create)
export type SignInNext =
  | { kind: "stay" }
  | { kind: "draft"; action: DraftContinuation }
  | { kind: "tripInfo"; action: "details" | "create" };

// 떠나기 전에 적어 둔 것. path는 떠난 화면의 주소이고, kept는 화면마다 자기 이름으로 적어 둔 입력이다
export interface SignInReturn {
  path: string;
  next: SignInNext;
  kept: Record<string, unknown>;
}

// 서버가 확인한 결과. 구글 화면에서 취소했으면 cancelled, 다녀온 결과가 없으면(구글 화면에서 뒤로 가기) none
export type GoogleSignInResult =
  | { status: "ok"; id_token: string; nonce: string }
  | { status: "cancelled" | "failed" | "none" };

const RETURN_KEY = "plate:google-sign-in";
// 여행 정보 입력 화면이 적어 두는 이름(고른 여행지는 앱이, 나머지는 그 화면이 되살린다)
export const TRIP_INFO_KEPT = "trip-info";

// 화면이 떠 있는 동안 구글로 떠나면 함께 적어 둘 입력
const keepers = new Map<string, () => unknown>();

export function keepForSignIn(name: string, read: () => unknown): () => void {
  keepers.set(name, read);
  return () => {
    keepers.delete(name);
  };
}

// 구글로 떠나는 중인지. 입력하던 것은 적어 두었으므로 나가기 전에 묻는 화면도 이때는 묻지 않는다
let leaving = false;

export function isLeavingToGoogle(): boolean {
  return leaving;
}

// 이어서 할 일과 입력을 적어 두고 구글로 떠난다
export function goToGoogleSignIn(next: SignInNext) {
  const kept = Object.fromEntries([...keepers].map(([name, read]) => [name, read()]));
  const signInReturn: SignInReturn = { path: window.location.pathname, next, kept };
  sessionStorage.setItem(RETURN_KEY, JSON.stringify(signInReturn));
  leaving = true;
  // 구글 화면에서 뒤로 가기로 돌아오면 브라우저가 이 화면을 떠날 때 그대로 되살린다
  window.addEventListener(
    "pageshow",
    () => {
      leaving = false;
    },
    { once: true }
  );
  const returnTo = window.location.pathname + window.location.search;
  window.location.assign(`/api/v2/auth/google/start?${new URLSearchParams({ return_to: returnTo })}`);
}

// 구글에 다녀온 화면이면 적어 둔 것을 꺼낸다. 새로고침할 때 다시 쓰지 않게 바로 지운다
export function takeSignInReturn(): SignInReturn | null {
  const saved = sessionStorage.getItem(RETURN_KEY);
  sessionStorage.removeItem(RETURN_KEY);
  return saved === null ? null : (JSON.parse(saved) as SignInReturn);
}

export async function fetchSignInResult(): Promise<GoogleSignInResult> {
  const response = await fetch("/api/v2/auth/google/result", { method: "POST" });
  if (!response.ok) {
    throw new Error(`로그인 결과를 받지 못함: ${response.status}`);
  }
  return response.json() as Promise<GoogleSignInResult>;
}
