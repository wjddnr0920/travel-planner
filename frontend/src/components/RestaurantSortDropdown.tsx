import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

import { CANDIDATE_SORT_OPTIONS, type CandidateSort } from "../lib/restaurantBrowse";

interface RestaurantSortDropdownProps {
  value: CandidateSort;
  onChange: (sort: CandidateSort) => void;
}

// 식당 고르기 창의 정렬 고르기. 지금 정렬을 적은 단추를 누르면 바로 아래에 정렬 목록이 펼쳐지고,
// 고르거나 바깥을 누르거나 Esc를 누르면 닫힌다. 고르거나 Esc로 닫으면 단추로 초점을 돌려준다.
// Esc는 목록만 닫는다. 목록을 품은 창이 같은 Esc로 함께 닫히지 않게, 창보다 먼저 받아 막는다(preventDefault)
export default function RestaurantSortDropdown({ value, onChange }: RestaurantSortDropdownProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const current = CANDIDATE_SORT_OPTIONS.find((option) => option.value === value)!;

  useEffect(() => {
    if (!open) {
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current!.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (open && event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current!.focus();
    }
  }

  function choose(sort: CandidateSort) {
    setOpen(false);
    triggerRef.current!.focus();
    if (sort !== value) {
      onChange(sort);
    }
  }

  return (
    <div className="restaurant-sort" ref={rootRef} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        className="restaurant-sort-trigger"
        aria-expanded={open}
        aria-label={`정렬 ${current.label}`}
        onClick={() => setOpen((previous) => !previous)}
      >
        {current.label}
        <ChevronDown aria-hidden="true" strokeWidth={2.4} />
      </button>
      {open ? (
        <div className="restaurant-sort-menu" role="group" aria-label="정렬">
          {CANDIDATE_SORT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`restaurant-sort-option ${option.value === value ? "is-selected" : ""}`.trim()}
              aria-pressed={option.value === value}
              onClick={() => choose(option.value)}
            >
              {option.label}
              {option.value === value ? <Check aria-hidden="true" strokeWidth={2.6} /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
