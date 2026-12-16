import { useEffect } from "react";
import { useBlocker, type BlockerFunction } from "react-router-dom";

import { isLeavingToGoogle } from "./googleSignIn";

// 앱 안에서 옮겨 갈 때(링크·버튼·브라우저 뒤로·앞으로 가기) shouldBlock이 true인 이동은 확인 창으로 묻고,
// 떠나기를 고를 때만 옮겨 간다
export function useLeaveConfirm(shouldBlock: BlockerFunction, message: string) {
  const blocker = useBlocker(shouldBlock);

  useEffect(() => {
    if (blocker.state !== "blocked") {
      return;
    }
    if (window.confirm(message)) {
      // 뒤로 가기는 라우터가 주소를 되돌려 놓고 묻는다. 바로 옮기면 그 되돌림과 엇갈려 다음 차례로 미룬다(React Router의 usePrompt와 같다)
      setTimeout(blocker.proceed, 0);
    } else {
      blocker.reset();
    }
  }, [blocker, message]);
}

// 새로고침·창 닫기 전에는 브라우저가 묻게 한다. 구글로 로그인하러 떠날 때는 입력하던 것을 적어 두어 묻지 않는다
export function useBeforeUnloadWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => {
      if (isLeavingToGoogle()) {
        return;
      }
      event.preventDefault();
      // 브라우저마다 preventDefault와 returnValue 중 하나만 보는 경우가 있다
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}
