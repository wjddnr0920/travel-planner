import { useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { CATEGORY_ICON_URLS } from "./categoryMarkerIcons";

interface CategoryChipsProps {
  // 고른 범위의 종류별 곳 수(많은 순)
  categories: Array<{ category: string; count: number }>;
  // 고른 범위의 전체 곳 수
  total: number;
  // 고른 종류. null이면 전체
  selected: string | null;
  onChange: (category: string | null) => void;
}

// 지역 화면의 음식 종류 칩. 넓은 화면의 패널에서는 한 줄로 두고, 넘치면 옆으로 밀어 보거나 "더 보기"로 펼친다.
// 좁은 화면에서는 "더 보기" 없이 지금처럼 보여 준다(배치는 CSS가 가린다)
export default function CategoryChips({ categories, total, selected, onChange }: CategoryChipsProps) {
  const chipsId = useId();
  const chipsRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // 접힌 한 줄에 칩이 다 들어가지 않는지. 넘칠 때만 "더 보기"를 보여 준다
  const [overflowing, setOverflowing] = useState(false);
  const wasOpenRef = useRef(false);

  // 패널 폭이 화면 폭을 따라 바뀌니 줄의 폭이 바뀔 때마다 다시 잰다. 펼친 동안은 줄이 없어 재지 않는다
  useLayoutEffect(() => {
    if (open) {
      return;
    }
    const chips = chipsRef.current!;
    const measure = () => setOverflowing(chips.scrollWidth > chips.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(chips);
    return () => observer.disconnect();
  }, [open, categories]);

  // 접으면 고른 칩이 보이게 줄을 옮긴다
  useLayoutEffect(() => {
    if (wasOpenRef.current && !open) {
      chipsRef.current!.querySelector('[aria-pressed="true"]')!.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    wasOpenRef.current = open;
  }, [open]);

  // 펼친 칩은 패널 머리를 크게 차지한다. 칩을 고르면 줄을 접어 목록 자리를 돌려준다
  function choose(category: string | null) {
    onChange(category);
    setOpen(false);
  }

  return (
    <div className={`restaurants-category-row ${open ? "is-open" : ""}`.trim()} role="group" aria-label="음식 종류">
      {/* 한 줄일 때 키보드로 옮겨 간 칩이 줄 끝에 걸쳐 있으면 브라우저가 줄을 옮겨 주지 않아, 칩이 다 보이게 직접 옮긴다 */}
      <div
        className="restaurants-category-chips"
        id={chipsId}
        ref={chipsRef}
        onFocus={(event) => event.target.scrollIntoView({ block: "nearest", inline: "nearest" })}
      >
        <button
          type="button"
          className="restaurants-category-chip"
          aria-pressed={selected === null}
          onClick={() => choose(null)}
        >
          전체
          <span className="restaurants-category-count">{total}</span>
        </button>
        {categories.map((item) => (
          <button
            key={item.category}
            type="button"
            className="restaurants-category-chip has-icon"
            aria-pressed={selected === item.category}
            onClick={() => choose(item.category)}
          >
            {/* 지도에 찍는 것과 같은 음식 그림. 칩 글자가 종류를 알려 주니 그림은 읽지 않게 둔다 */}
            <img className="restaurants-category-icon" src={CATEGORY_ICON_URLS[item.category]} alt="" />
            {item.category}
            <span className="restaurants-category-count">{item.count}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        className={`restaurants-chips-toggle ${overflowing ? "" : "is-idle"}`.trim()}
        aria-expanded={open}
        aria-controls={chipsId}
        onClick={() => setOpen(!open)}
      >
        {open ? "접기" : "더 보기"}
        <ChevronDown aria-hidden="true" />
      </button>
    </div>
  );
}
