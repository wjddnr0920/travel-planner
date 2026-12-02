import { useEffect } from "react";

// 저장하지 않은 편집이 있는지 단계 화면에 알리고(레일·홈·새 여행 만들기로 떠날 때 확인), 새로고침·창 닫기 전에는 브라우저가 묻게 한다
export function useUnsavedEdits(dirty: boolean, onDirtyChange: (dirty: boolean) => void) {
  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange(false), [onDirtyChange]);

  useEffect(() => {
    if (!dirty) {
      return;
    }
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // 브라우저마다 preventDefault와 returnValue 중 하나만 보는 경우가 있다
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}
