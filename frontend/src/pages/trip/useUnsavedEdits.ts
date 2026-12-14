import { useEffect } from "react";

import { useBeforeUnloadWarning } from "../../lib/leaveGuards";

// 저장하지 않은 편집이 있는지 단계 화면에 알리고(레일·홈·새 여행 만들기·브라우저 뒤로 가기로 떠날 때 확인), 새로고침·창 닫기 전에는 브라우저가 묻게 한다
export function useUnsavedEdits(dirty: boolean, onDirtyChange: (dirty: boolean) => void) {
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  useBeforeUnloadWarning(dirty);
}
