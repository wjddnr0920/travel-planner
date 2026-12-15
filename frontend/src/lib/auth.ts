// 로그인(Supabase Auth). 구글 로그인 버튼이 준 ID 토큰을 Supabase에 넘겨 로그인하고, 로그인 상태를 화면에 알린다.
// 로그인 상태는 Supabase가 브라우저에 남겨 두어 새로고침해도 유지되고, 토큰도 알아서 새로 받는다

import { createClient, type Session } from "@supabase/supabase-js";
import { useSyncExternalStore } from "react";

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

// 화면이 보는 로그인 상태. 저장된 로그인을 읽는 동안은 loading이다(로그인 단추가 잠깐 보였다 사라지지 않게)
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

// 처음 저장된 로그인을 읽을 때와 로그인·로그아웃·토큰 갱신을 모두 이 알림으로 받는다
supabase.auth.onAuthStateChange((_event, session) => {
  state = toState(session);
  listeners.forEach((listener) => listener());
});

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAuth(): AuthState {
  return useSyncExternalStore(subscribe, () => state);
}

// 구글 로그인 버튼이 준 ID 토큰으로 로그인한다. nonce는 버튼에 넘긴 해시의 원래 값이다
export async function signInWithGoogle(idToken: string, nonce: string): Promise<void> {
  const { error } = await supabase.auth.signInWithIdToken({ provider: "google", token: idToken, nonce });
  if (error) {
    throw error;
  }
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
