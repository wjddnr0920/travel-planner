import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { AI_ENABLED } from "../../lib/aiFeatures";
import { goToGoogleSignIn, type SignInNext } from "../../lib/googleSignIn";
import { useDrawerKeyboard } from "../../lib/useDrawerKeyboard";
import BrandLogo from "../BrandLogo";
import GoogleSignInButton from "./GoogleSignInButton";

const SIGN_IN_ERROR = "로그인하지 못했어요. 잠시 후 다시 시도해 주세요.";
const DEFAULT_MESSAGE = `로그인하면 일정을 저장하고 ${AI_ENABLED ? "AI로 만들" : "시간표를 만들"} 수 있어요.`;
const STAY: SignInNext = { kind: "stay" };

interface LoginDialogProps {
  // 안내 한 줄. 누른 동작이 있으면 그 동작에 맞춘 말이고, 없으면 기본 안내다
  message?: string;
  // 로그인하고 돌아와 이어서 할 일. 없으면 보던 화면으로 돌아오기만 한다
  next?: SignInNext;
  // 구글에 다녀왔지만 로그인하지 못해 다시 연 창인지
  failed?: boolean;
  onClose: () => void;
}

// 로그인 창. [Google 계정으로 로그인]을 누르면 같은 화면에서 구글로 넘어갔다가 보던 화면으로 돌아온다.
// 열면 닫기 버튼에 초점, Tab은 창 안에서, Esc·닫기 버튼·바깥으로 닫는다(고르기 창과 같은 키보드)
export default function LoginDialog({ message = DEFAULT_MESSAGE, next = STAY, failed = false, onClose }: LoginDialogProps) {
  // 버튼을 눌러 구글로 넘어가는 중인지
  const [leaving, setLeaving] = useState(false);
  const { panelRef, closeButtonRef, onKeyDown } = useDrawerKeyboard({ open: true, onClose });

  // 구글 화면에서 뒤로 가기로 돌아오면 브라우저가 이 창을 떠날 때 그대로 되살린다. 버튼을 다시 누를 수 있게 한다
  useEffect(() => {
    const comeBack = () => setLeaving(false);
    window.addEventListener("pageshow", comeBack);
    return () => window.removeEventListener("pageshow", comeBack);
  }, []);

  function signIn() {
    setLeaving(true);
    goToGoogleSignIn(next);
  }

  return createPortal(
    <div
      className="login-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        ref={panelRef}
        className="login-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-title"
        onKeyDown={onKeyDown}
      >
        <button ref={closeButtonRef} type="button" className="login-dialog-close" aria-label="닫기" onClick={onClose}>
          <X aria-hidden="true" />
        </button>
        <BrandLogo />
        <h2 id="login-title">plate에 로그인</h2>
        <p className="login-dialog-help">{message}</p>
        <GoogleSignInButton busy={leaving} onClick={signIn} />
        {failed && !leaving ? (
          <p className="login-dialog-error" role="alert">
            {SIGN_IN_ERROR}
          </p>
        ) : null}
      </section>
    </div>,
    document.body
  );
}
