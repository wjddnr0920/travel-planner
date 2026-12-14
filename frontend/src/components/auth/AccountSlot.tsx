import { CircleUserRound } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { type AccountUser, signOut, useAuth } from "../../lib/auth";
import LoginDialog from "./LoginDialog";

const SIGN_OUT_ERROR = "로그아웃하지 못했어요. 잠시 후 다시 시도해 주세요.";

interface AccountSlotProps {
  // 놓이는 자리: 상단 메뉴, 여행 화면 단계 막대 맨 아래, 식당 지역 화면 패널 머리
  variant: "nav" | "rail" | "panel";
}

// 계정 자리. 로그인 전에는 사람 그림 + '로그인'(누르면 로그인 창), 로그인 뒤에는 프로필 사진(누르면 이름·이메일·로그아웃)
export default function AccountSlot({ variant }: AccountSlotProps) {
  const auth = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);

  // 저장된 로그인을 읽는 동안은 자리만 잡아 둔다
  if (auth.status === "loading") {
    return <span className={`account-slot account-slot--${variant} account-slot-placeholder`} aria-hidden="true" />;
  }

  if (auth.status === "signedOut") {
    return (
      <span className={`account-slot account-slot--${variant}`}>
        <button type="button" className="account-login" onClick={() => setDialogOpen(true)}>
          <CircleUserRound aria-hidden="true" />
          <span className="account-login-label">로그인</span>
        </button>
        {dialogOpen ? <LoginDialog onClose={() => setDialogOpen(false)} /> : null}
      </span>
    );
  }

  return <AccountMenu variant={variant} user={auth.user} />;
}

function AccountMenu({ variant, user }: { variant: AccountSlotProps["variant"]; user: AccountUser }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slotRef = useRef<HTMLSpanElement>(null);
  const avatarRef = useRef<HTMLButtonElement>(null);
  const signOutRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // 메뉴를 열면 로그아웃에 초점을 두고, 메뉴 밖을 누르면 닫는다
  useEffect(() => {
    if (!open) {
      return;
    }
    signOutRef.current!.focus();
    const closeOutside = (event: PointerEvent) => {
      if (!slotRef.current!.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  function closeOnEscape(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      avatarRef.current!.focus();
    }
  }

  async function handleSignOut() {
    setError(null);
    try {
      await signOut();
    } catch {
      setError(SIGN_OUT_ERROR);
    }
  }

  return (
    <span ref={slotRef} className={`account-slot account-slot--${variant}`} onKeyDown={closeOnEscape}>
      <button
        ref={avatarRef}
        type="button"
        className="account-avatar"
        aria-label={`${user.name} 계정 메뉴`}
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
      >
        <Avatar user={user} />
      </button>
      {open ? (
        <div id={menuId} className="account-menu">
          <p className="account-menu-name">{user.name}</p>
          {user.email ? <p className="account-menu-email">{user.email}</p> : null}
          <div className="account-menu-divider" aria-hidden="true" />
          <button ref={signOutRef} type="button" className="account-menu-item" onClick={handleSignOut}>
            로그아웃
          </button>
          {error ? (
            <p className="account-menu-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </span>
  );
}

// 구글 프로필 사진. 없거나 불러오지 못하면 이름(없으면 이메일) 첫 글자
function Avatar({ user }: { user: AccountUser }) {
  const [broken, setBroken] = useState(false);
  if (user.avatarUrl && !broken) {
    return <img src={user.avatarUrl} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />;
  }
  return <span aria-hidden="true">{(user.name || user.email || "?").slice(0, 1).toUpperCase()}</span>;
}
