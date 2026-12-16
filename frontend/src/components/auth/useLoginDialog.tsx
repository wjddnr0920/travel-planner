import { useEffect, useState, type ReactNode } from "react";

import { takeSignInOutcome, useAuth } from "../../lib/auth";
import LoginDialog from "./LoginDialog";

// [로그인] 버튼으로 여닫는 로그인 창. 로그인하면 보던 화면으로 돌아온다.
// 구글에 다녀왔지만 로그인하지 못했으면 이유와 함께 다시 연다(취소했으면 그대로 둔다)
export function useLoginDialog(): { loginDialog: ReactNode; openLoginDialog: () => void } {
  const auth = useAuth();
  const [dialog, setDialog] = useState<{ failed: boolean } | null>(null);

  useEffect(() => {
    if (auth.status !== "loading" && takeSignInOutcome("stay")?.status === "failed") {
      setDialog({ failed: true });
    }
  }, [auth.status]);

  return {
    loginDialog: dialog ? <LoginDialog failed={dialog.failed} onClose={() => setDialog(null)} /> : null,
    openLoginDialog: () => setDialog({ failed: false })
  };
}
