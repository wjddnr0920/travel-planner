import { useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { CATEGORY_ICON_URLS } from "./categoryMarkerIcons";

interface CategoryChipsProps {
  // 고른 범위의 종류(많은 순)와 곳 수. 곳 수가 없으면 칩에 숫자를 붙이지 않는다(일정 지도의 식당 보기)
  categories: Array<{ category: string; count?: number }>;
  // 고른 범위의 전체 곳 수. 없으면 [전체]에 숫자를 붙이지 않는다
  total?: number;
  // 고른 종류들. 비어 있으면 전체
  selected: string[];
  onChange: (selected: string[]) => void;
}

// 음식 종류 칩(식당 둘러보기 지역 화면, 여행의 식당 둘러보기, 식당 고르기 창, 일정 지도의 식당 보기). 여러 종류를 고를 수 있다: 칩을 누르면 켜고 끄고,
// [전체]를 누르거나 다 끄면 전체다. 넓은 화면의 패널에서는 한 줄로 두고, 넘치면 옆으로 밀어 보거나 "더 보기"로 펼친다.
// 펼친 줄은 칩을 골라도 그대로 두고 "접기"를 누를 때 접는다. 좁은 화면에서는 "더 보기" 없이 보여 준다(배치는 CSS가 가린다)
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

  // 접으면 고른 칩(여럿이면 줄에서 맨 앞의 것)이 보이게 줄을 옮긴다
  useLayoutEffect(() => {
    if (wasOpenRef.current && !open) {
      chipsRef.current!.querySelector('[aria-pressed="true"]')!.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    wasOpenRef.current = open;
  }, [open]);

  // 종류 칩은 켜고 끈다
  function toggle(category: string) {
    onChange(selected.includes(category) ? selected.filter((item) => item !== category) : [...selected, category]);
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
          aria-pressed={selected.length === 0}
          onClick={() => onChange([])}
        >
          전체
          {total === undefined ? null : (
            <span className="restaurants-category-count">{total.toLocaleString("ko-KR")}</span>
          )}
        </button>
        {categories.map((item) => (
          <button
            key={item.category}
            type="button"
            className="restaurants-category-chip has-icon"
            aria-pressed={selected.includes(item.category)}
            onClick={() => toggle(item.category)}
          >
            {/* 지도에 찍는 것과 같은 음식 그림. 칩 글자가 종류를 알려 주니 그림은 읽지 않게 둔다 */}
            <img className="restaurants-category-icon" src={CATEGORY_ICON_URLS[item.category]} alt="" />
            {item.category}
            {item.count === undefined ? null : (
              <span className="restaurants-category-count">{item.count.toLocaleString("ko-KR")}</span>
            )}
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
