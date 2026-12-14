import { ChevronDown } from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// 버튼과 목록의 글: 장소 카드는 다른 날로 옮기고, 찜한 식당 칸의 식당은 일차에 넣는다
const ACTION_TEXT = {
  move: { button: "다른 날로 옮기기", menu: "옮길 날", item: (day: number) => `${day}일차로 옮기기` },
  add: { button: "일차에 넣기", menu: "넣을 날", item: (day: number) => `${day}일차에 넣기` }
};

interface MoveDayMenuProps {
  // 옮기거나 넣을 장소 이름(버튼과 목록을 읽어 줄 때 쓴다)
  name: string;
  // 옮기거나 넣을 수 있는 날
  days: number[];
  disabled: boolean;
  onMove: (day: number) => void;
  // 다른 날로 옮기기(기본)인지 일차에 넣기인지
  action?: keyof typeof ACTION_TEXT;
}

// 버튼과 목록 사이, 목록과 화면 끝 사이(px)
const MENU_GAP = 6;
const VIEWPORT_MARGIN = 8;

// "다른 날로 옮기기"("일차에 넣기") 버튼과 누르면 펼쳐지는 날 목록. 모양은 지도 카드의 "일정에 담기" 메뉴와 같다.
// 장소 카드가 넘치는 부분을 잘라서 목록은 body에 띄우고, 버튼 아래(자리가 모자라면 위)에 맞춘다
export default function MoveDayMenu({ name, days, disabled, onMove, action = "move" }: MoveDayMenuProps) {
  const text = ACTION_TEXT[action];
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // 목록을 버튼 자리에 맞추고, 패널을 스크롤하거나 창 크기가 바뀌면 따라간다. 열면 첫 날에 초점을 둔다
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const button = buttonRef.current!;
    const menu = menuRef.current!;
    const place = () => {
      const rect = button.getBoundingClientRect();
      const below = rect.bottom + MENU_GAP;
      const top =
        below + menu.offsetHeight <= window.innerHeight - VIEWPORT_MARGIN ? below : rect.top - MENU_GAP - menu.offsetHeight;
      const left = Math.max(VIEWPORT_MARGIN, Math.min(window.innerWidth - menu.offsetWidth - VIEWPORT_MARGIN, rect.left));
      menu.style.minWidth = `${rect.width}px`;
      menu.style.top = `${top}px`;
      menu.style.left = `${left}px`;
    };
    place();
    menu.querySelector("button")!.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  // 목록 밖을 누르면 닫는다
  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!buttonRef.current!.contains(target) && !menuRef.current!.contains(target)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  // 위·아래 화살표로 날을 옮겨 다니고, Esc는 닫고 버튼으로 돌아간다. Tab은 닫고 버튼 다음 칸으로 넘어간다
  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const items = [...menuRef.current!.querySelectorAll("button")];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length].focus();
      return;
    }
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") {
        event.preventDefault();
      }
      setOpen(false);
      buttonRef.current!.focus();
    }
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="trip-place-move trip-move-day"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${name} ${text.button}`}
        onClick={() => setOpen((value) => !value)}
      >
        {text.button}
        <ChevronDown aria-hidden="true" strokeWidth={2.5} />
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="trip-move-day-menu"
              role="menu"
              aria-label={`${name} ${text.menu}`}
              onKeyDown={handleMenuKeyDown}
            >
              {days.map((day) => (
                <button
                  key={day}
                  type="button"
                  role="menuitem"
                  className="trip-move-day-item"
                  onClick={() => {
                    setOpen(false);
                    onMove(day);
                  }}
                >
                  {text.item(day)}
                </button>
              ))}
            </div>,
            document.body
          )
        : null}
    </>
  );
}
