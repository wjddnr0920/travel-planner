// 구글 로그인 버튼(Google Identity Services). 버튼은 구글이 그려 주는 표준 버튼(iframe)이고, 누르면 구글 계정을 고르는 창이 뜬다.
// 받은 ID 토큰을 Supabase로 넘겨 로그인하므로, 구글 화면에는 Supabase 주소 대신 plate와 우리 주소가 보인다

const SCRIPT_URL = "https://accounts.google.com/gsi/client";
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string;

interface GoogleAccountsId {
  initialize(config: { client_id: string; nonce: string; callback: (response: { credential: string }) => void }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      type: "standard";
      theme: "outline";
      size: "large";
      shape: "pill";
      text: "signin_with";
      logo_alignment: "left";
      width: number;
      locale: string;
    }
  ): void;
}

// 스크립트는 처음 쓸 때 한 번만 불러온다. 못 불러오면 다음에 다시 시도한다
let scriptLoad: Promise<GoogleAccountsId> | null = null;

function loadGoogleAccounts(): Promise<GoogleAccountsId> {
  scriptLoad ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => resolve((window as unknown as { google: { accounts: { id: GoogleAccountsId } } }).google.accounts.id);
    script.onerror = () => {
      scriptLoad = null;
      script.remove();
      reject(new Error("구글 로그인 스크립트를 불러오지 못했어요."));
    };
    document.head.append(script);
  });
  return scriptLoad;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// 로그인할 때마다 새로 만드는 일회용 값. 구글에는 해시를 넘기고 Supabase에는 원래 값을 넘겨,
// 받은 토큰이 이번 로그인에서 나온 것인지 Supabase가 확인한다
async function createNonce(): Promise<{ raw: string; hashed: string }> {
  const raw = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return { raw, hashed: toHex(new Uint8Array(digest)) };
}

// container에 구글 로그인 버튼(테두리형·알약 모양)을 그린다. 사용자가 계정을 고르면 ID 토큰과 원래 nonce를 넘긴다
export async function renderGoogleButton(
  container: HTMLElement,
  onCredential: (idToken: string, nonce: string) => void
): Promise<void> {
  const [accounts, nonce] = await Promise.all([loadGoogleAccounts(), createNonce()]);
  accounts.initialize({
    client_id: CLIENT_ID,
    nonce: nonce.hashed,
    callback: (response) => onCredential(response.credential, nonce.raw)
  });
  accounts.renderButton(container, {
    type: "standard",
    theme: "outline",
    size: "large",
    shape: "pill",
    text: "signin_with",
    logo_alignment: "left",
    width: 300,
    locale: "ko"
  });
}
