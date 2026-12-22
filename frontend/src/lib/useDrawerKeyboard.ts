import { type KeyboardEvent, useEffect, useRef } from "react";

// 창 안에서 Tab으로 갈 수 있는 것. 장소 검색 칸(Google 위젯)은 안쪽이 닫혀 있어 칸 자체로 센다
const TABBABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
  "gmp-basic-place-autocomplete"
].join(",");

interface DrawerKeyboardOptions {
  // 창이 화면에 열려 있는지(닫는 동안은 아니다)
  open: boolean;
  onClose: () => void;
  // Esc를 누르면 창을 닫기 전에 부른다. 창 안에서 먼저 닫을 것(식당 정보, 펼친 목록 등)을 닫았거나
  // 창을 닫지 않아야 하면 true를 돌려준다
  onEscape?: (event: KeyboardEvent<HTMLElement>) => boolean;
}

// 창(식당·숙소·공항 고르기, 로그인, AI 창, 사진 크게 보기, 3단계 안내)의 키보드. 창이 뒤를 덮어 마우스로는 누를 수 없지만,
// 키보드로는 가려진 버튼에 닿아 일정이 바뀌어서 초점을 창 안에 둔다.
// 열면 닫기 버튼(없는 창은 창 자체)에 초점을 두고, Tab·Shift+Tab은 창 안에서만 돌고, Esc로 닫는다.
// 창이 닫히면(Esc, 닫기 버튼, 바깥, 고른 뒤) 창을 연 버튼으로 초점을 돌려준다(그 버튼이 남아 있을 때)
export function useDrawerKeyboard({ open, onClose, onEscape }: DrawerKeyboardOptions) {
  const panelRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const opener = document.activeElement;
    (closeButtonRef.current ?? panelRef.current!).focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) {
        opener.focus();
      }
    };
  }, [open]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") {
      // 창 안의 정렬 목록처럼 먼저 받아 닫은 것(preventDefault)이 있으면 창은 그대로 둔다
      if (event.defaultPrevented || onEscape?.(event)) {
        return;
      }
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== "Tab") {
      return;
    }
    // 보이는 것만 센다(식당 정보를 여는 동안 숨긴 줄 등)
    const items = [...panelRef.current!.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)].filter(
      (element) => element.getClientRects().length > 0
    );
    const first = items[0];
    const last = items[items.length - 1];
    // 창 바탕을 눌러 창 자체에 초점이 있으면(tabIndex가 -1인 창) 처음에 있는 것으로 본다
    const focused = document.activeElement;
    if (event.shiftKey ? focused === first || focused === panelRef.current : focused === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }

  return { panelRef, closeButtonRef, onKeyDown };
}
