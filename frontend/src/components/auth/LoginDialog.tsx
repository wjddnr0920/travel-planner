import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { signInWithGoogle } from "../../lib/auth";
import { renderGoogleButton } from "../../lib/googleSignIn";
import { useDrawerKeyboard } from "../../lib/useDrawerKeyboard";
import BrandLogo from "../BrandLogo";
import ReloadButton from "../ReloadButton";

const BUTTON_LOAD_ERROR = "구글 로그인을 불러오지 못했어요.";
const SIGN_IN_ERROR = "로그인하지 못했어요. 잠시 후 다시 시도해 주세요.";
const DEFAULT_MESSAGE = "로그인하면 일정을 저장하고 AI로 만들 수 있어요.";

interface LoginDialogProps {
  // 안내 한 줄. 누른 동작이 있으면 그 동작에 맞춘 말이고, 없으면 기본 안내다
  message?: string;
  onClose: () => void;
  // 로그인하면 부른다(누르던 동작을 이어서 한다). 없으면 창만 닫는다
  onSignedIn?: () => void;
}

// 로그인 창. 구글이 그려 주는 로그인 버튼을 두고, 계정을 고르면 Supabase로 로그인한 뒤 닫거나 누르던 동작을 이어서 한다.
// 구글 버튼을 불러오지 못하면 그 자리에 [다시 불러오기]를 둔다.
// 열면 닫기 버튼에 초점, Tab은 창 안에서, Esc·닫기 버튼·바깥으로 닫는다(고르기 창과 같은 키보드)
export default function LoginDialog({ message = DEFAULT_MESSAGE, onClose, onSignedIn }: LoginDialogProps) {
  const buttonRef = useRef<HTMLDivElement>(null);
  // 버튼은 다시 불러올 때만 그리므로, 그사이 바뀐 닫기·이어서 하기 함수는 여기서 읽는다
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onSignedInRef = useRef(onSignedIn);
  onSignedInRef.current = onSignedIn;
  const [error, setError] = useState<string | null>(null);
  // 구글 버튼을 불러오지 못했는지와, 다시 불러올 때마다 늘리는 수
  const [buttonFailed, setButtonFailed] = useState(false);
  const [buttonAttempt, setButtonAttempt] = useState(0);
  const { panelRef, closeButtonRef, onKeyDown } = useDrawerKeyboard({ open: true, onClose });

  useEffect(() => {
    let active = true;
    renderGoogleButton(buttonRef.current!, (idToken, nonce) => {
      setError(null);
      signInWithGoogle(idToken, nonce).then(
        () => {
          if (active) {
            (onSignedInRef.current ?? onCloseRef.current)();
          }
        },
        () => {
          if (active) {
            setError(SIGN_IN_ERROR);
          }
        }
      );
    }).catch(() => {
      if (active) {
        setButtonFailed(true);
        setError(BUTTON_LOAD_ERROR);
      }
    });
    return () => {
      active = false;
    };
  }, [buttonAttempt]);

  // [다시 불러오기]는 누르면 사라지니 초점을 닫기 버튼으로 옮긴다(다음 Esc·Tab이 창 안에서 이어지게)
  function reloadButton() {
    closeButtonRef.current!.focus();
    setButtonFailed(false);
    setError(null);
    setButtonAttempt((count) => count + 1);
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
        {/* 구글이 버튼을 그려 넣는 칸. 불러오지 못하면 감추고 그 자리에 단추를 둔다 */}
        <div ref={buttonRef} className="login-google-button" hidden={buttonFailed} />
        {buttonFailed ? (
          <div className="login-google-button">
            <ReloadButton onClick={reloadButton} />
          </div>
        ) : null}
        {error ? (
          <p className="login-dialog-error" role="alert">
            {error}
          </p>
        ) : null}
        {/* 구글 버튼(iframe) 안에서 Tab으로 빠져나오면 여기서 받아 창 처음으로 돌려준다 */}
        <span tabIndex={0} data-focus-guard="" onFocus={() => closeButtonRef.current?.focus()} />
      </section>
    </div>,
    document.body
  );
}
