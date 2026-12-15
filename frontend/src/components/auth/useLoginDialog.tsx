import { useEffect, useState, type ReactNode } from "react";

import { useAuth } from "../../lib/auth";
import LoginDialog from "./LoginDialog";

// [로그인] 버튼으로 여닫는 로그인 창. 로그인하면 창을 둔 화면이 바뀌며 창이 먼저 사라져 닫기가 불리지 않으므로,
// 로그인되면 여기서 닫는다. 열린 채로 두면 로그아웃했을 때 창이 다시 뜬다
export function useLoginDialog(): { loginDialog: ReactNode; openLoginDialog: () => void } {
  const auth = useAuth();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (auth.status === "signedIn") {
      setOpen(false);
    }
  }, [auth.status]);

  return {
    loginDialog: open ? <LoginDialog onClose={() => setOpen(false)} /> : null,
    openLoginDialog: () => setOpen(true)
  };
}
