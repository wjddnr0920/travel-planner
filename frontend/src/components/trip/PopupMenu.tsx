import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface PopupMenuItem {
  label: string;
  onSelect: () => void;
  // 지우는 일은 빨간 글씨로 보여 준다
  danger?: boolean;
  // 여러 값 중 지금 값(머무는 시간). 목록을 열면 이 줄이 보이게 하고 초점을 둔다
  current?: boolean;
}

interface PopupMenuProps {
  // 누르면 목록을 여는 단추
  className: string;
  buttonLabel: string;
  children: ReactNode;
  // 목록을 읽어 주는 이름
  menuLabel: string;
  // 묶음 사이에는 줄을 긋는다
  groups: PopupMenuItem[][];
  disabled?: boolean;
  // 단추의 왼쪽에 맞출지 오른쪽에 맞출지
  align?: "left" | "right";
}

// 단추와 목록 사이, 목록과 화면 끝 사이(px)
const MENU_GAP = 6;
const VIEWPORT_MARGIN = 8;

// 누르면 펼쳐지는 목록(카드·일차의 ⋯, 머무는 시간, 찜한 식당 넣기). 모양은 지도 카드의 "일정에 담기" 메뉴와 같다.
// 카드가 넘치는 부분을 잘라서 목록은 body에 띄우고, 단추 아래(자리가 모자라면 위)에 맞춘다
export default function PopupMenu({
  className,
  buttonLabel,
  children,
  menuLabel,
  groups,
  disabled = false,
  align = "left"
}: PopupMenuProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // 목록을 단추 자리에 맞추고, 패널을 스크롤하거나 창 크기가 바뀌면 따라간다. 열면 지금 값(없으면 첫 줄)에 초점을 둔다
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const button = buttonRef.current!;
    const menu = menuRef.current!;
    const place = () => {
      const rect = button.getBoundingClientRect();
      const below = rect.bottom + MENU_GAP;
      const fitsBelow = below + menu.offsetHeight <= window.innerHeight - VIEWPORT_MARGIN;
      const top = fitsBelow ? below : Math.max(VIEWPORT_MARGIN, rect.top - MENU_GAP - menu.offsetHeight);
      const wanted = align === "left" ? rect.left : rect.right - menu.offsetWidth;
      const left = Math.max(VIEWPORT_MARGIN, Math.min(window.innerWidth - menu.offsetWidth - VIEWPORT_MARGIN, wanted));
      menu.style.minWidth = `${rect.width}px`;
      menu.style.top = `${top}px`;
      menu.style.left = `${left}px`;
    };
    place();
    const current = menu.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? menu.querySelector("button")!;
    menu.scrollTop = current.offsetTop - (menu.clientHeight - current.offsetHeight) / 2;
    current.focus({ preventScroll: true });
    // 목록 안을 내리는 것은 빼고, 단추가 움직일 때만 따라간다
    const follow = (event: Event) => {
      if (event.target !== menu) {
        place();
      }
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", follow, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", follow, true);
    };
  }, [open, align]);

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

  // 위·아래 화살표로 줄을 옮겨 다니고, Esc는 닫고 단추로 돌아간다. Tab은 닫고 단추 다음 칸으로 넘어간다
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
        className={className}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={buttonLabel}
        onClick={() => setOpen((value) => !value)}
      >
        {children}
      </button>
      {open
        ? createPortal(
            <div
              ref={menuRef}
              className="trip-popup-menu"
              role="menu"
              aria-label={menuLabel}
              onKeyDown={handleMenuKeyDown}
            >
              {groups.map((items, groupIndex) => (
                <div key={groupIndex} className="trip-popup-menu-group" role="none">
                  {items.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      role={item.current === undefined ? "menuitem" : "menuitemradio"}
                      aria-checked={item.current}
                      className={`trip-popup-menu-item ${item.danger ? "is-danger" : ""}`.trim()}
                      onClick={() => {
                        setOpen(false);
                        item.onSelect();
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              ))}
            </div>,
            document.body
          )
        : null}
    </>
  );
}
