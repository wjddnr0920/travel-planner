// 로그인(Supabase Auth). 구글에 다녀와 받은 ID 토큰을 Supabase에 넘겨 로그인하고, 로그인 상태를 화면에 알린다.
// 로그인 상태는 Supabase가 브라우저에 남겨 두어 새로고침해도 유지되고, 토큰도 알아서 새로 받는다

import { createClient, type Session } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";

import { fetchSignInResult, takeSignInReturn, type SignInNext } from "./googleSignIn";

const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string
);

export interface AccountUser {
  // 계정 ID. 로그인한 계정이 바뀌었는지 볼 때 쓴다(토큰을 새로 받아도 그대로다)
  id: string;
  name: string;
  email: string | null;
  // 구글 프로필 사진. 없으면 이름 첫 글자를 보여 준다
  avatarUrl: string | null;
}

// 화면이 보는 로그인 상태. 저장된 로그인을 읽거나 구글에 다녀온 로그인을 마치는 동안은 loading이다
// (로그인 단추나 로그인 안내가 잠깐 보였다 사라지지 않게)
export type AuthState = { status: "loading" } | { status: "signedOut" } | { status: "signedIn"; user: AccountUser };

let state: AuthState = { status: "loading" };
const listeners = new Set<() => void>();

function toState(session: Session | null): AuthState {
  if (!session) {
    return { status: "signedOut" };
  }
  const { user } = session;
  // 구글 계정 정보(이름·사진)는 user_metadata에 담긴다
  const metadata = user.user_metadata as { full_name?: string; name?: string; avatar_url?: string; picture?: string };
  return {
    status: "signedIn",
    user: {
      id: user.id,
      name: metadata.full_name ?? metadata.name ?? user.email ?? "",
      email: user.email ?? null,
      avatarUrl: metadata.avatar_url ?? metadata.picture ?? null
    }
  };
}

function publish(next: AuthState) {
  state = next;
  listeners.forEach((listener) => listener());
}

// 구글에 다녀온 화면이면 떠나기 전에 적어 둔 것(이어서 할 일, 화면의 입력)
const signInReturn = takeSignInReturn();
// 구글에 다녀온 로그인을 마치는 중인지. 그동안 받은 로그인 상태는 latest에만 둔다
let finishing = signInReturn !== null;
let latest: AuthState = { status: "loading" };

// 처음 저장된 로그인을 읽을 때와 로그인·로그아웃·토큰 갱신을 모두 이 알림으로 받는다
supabase.auth.onAuthStateChange((_event, session) => {
  latest = toState(session);
  if (!finishing) {
    publish(latest);
  }
});

type SignInStatus = "signedIn" | "cancelled" | "failed";

// 구글에 다녀온 결과. 이어서 할 화면이 한 번 가져간다
let outcome: { status: SignInStatus; next: SignInNext } | null = null;

// 서버가 구글과 확인한 ID 토큰으로 로그인한다. nonce는 구글에 넘긴 해시의 원래 값이다
async function finishSignIn(): Promise<SignInStatus | "none"> {
  const result = await fetchSignInResult();
  if (result.status !== "ok") {
    return result.status;
  }
  const { error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: result.id_token,
    nonce: result.nonce
  });
  return error ? "failed" : "signedIn";
}

if (signInReturn) {
  // 서버나 Supabase에 닿지 못해도 실패로 알린다. 구글 화면에서 뒤로 가기로 돌아왔으면(none) 알릴 것이 없다
  void finishSignIn()
    .catch(() => "failed" as const)
    .then((status) => {
      // 떠난 화면으로 돌아오지 못했으면(구글 화면에서 오래 머물러 서버가 첫 화면으로 보냈으면) 이어서 할 일 없이 결과만 알린다
      const next: SignInNext = window.location.pathname === signInReturn.path ? signInReturn.next : { kind: "stay" };
      outcome = status === "none" ? null : { status, next };
      finishing = false;
      publish(latest);
    });
}

// 구글에 다녀온 결과 중 이 화면이 이어서 할 일(kind)이면 꺼낸다. 로그인 상태가 정해진 뒤(loading이 아닐 때) 부른다
export function takeSignInOutcome<Kind extends SignInNext["kind"]>(
  kind: Kind
): { status: SignInStatus; next: Extract<SignInNext, { kind: Kind }> } | null {
  if (outcome?.next.kind !== kind) {
    return null;
  }
  const taken = outcome as { status: SignInStatus; next: Extract<SignInNext, { kind: Kind }> };
  outcome = null;
  return taken;
}

// 구글로 떠나기 전에 이 이름으로 적어 둔 입력. 다녀온 화면이 아니면 undefined
export function keptBeforeSignIn<Kept>(name: string): Kept | undefined {
  return signInReturn?.kept[name] as Kept | undefined;
}

// 적어 둔 입력을 화면에 되살렸으면 지운다(그 화면을 다시 열 때는 처음부터 시작한다)
export function dropKeptBeforeSignIn(name: string) {
  delete signInReturn?.kept[name];
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAuth(): AuthState {
  return useSyncExternalStore(subscribe, () => state);
}

// 이 기기에서만 로그아웃한다(다른 기기의 로그인은 그대로)
export async function signOut(): Promise<void> {
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) {
    throw error;
  }
}

// 서버 요청에 붙일 로그인 토큰. 로그인하지 않았으면 null
export async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
