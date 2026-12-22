import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useDrawerKeyboard } from "../../lib/useDrawerKeyboard";

// 비추는 곳: 지도 검색창, 지도의 식당 버튼, 시간표 버튼. 화면에서 같은 이름의 data-tour를 붙인 자리다
export type TourStep = "search" | "restaurants" | "schedule";

const STEP_TEXT: Record<TourStep, { title: string; text: string }> = {
  search: { title: "가고 싶은 곳 찾기", text: "검색한 곳을 일정에 바로 담아요." },
  restaurants: { title: "여행자가 다녀온 식당", text: "버튼을 켜면 지도에 나와요." },
  schedule: { title: "마지막은 시간표", text: "담은 순서대로 대중교통 시간까지 넣은 시간표를 만들어요." }
};

interface PlanTourProps {
  // 차례로 비출 곳. 지금 화면에 있는 것만 넘긴다
  steps: TourStep[];
  onClose: () => void;
}

// 일정 화면을 처음 쓰는 사람에게 보여 주는 안내. 화면을 어둡게 하고 쓸 곳을 하나씩 밝게 비춘다.
// [건너뛰기]·[시작하기]·어두운 곳·Esc로 닫는다
export default function PlanTour({ steps, onClose }: PlanTourProps) {
  const [index, setIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const { panelRef, onKeyDown } = useDrawerKeyboard({ open: true, onClose });
  // 저장·만들기를 누르고 답이 오기 전에 [도움말]을 열었으면, 보는 동안 시간표 버튼이 사라져 단계가 줄어들 수 있다
  const current = Math.min(index, steps.length - 1);
  const step = steps[current];
  const last = current === steps.length - 1;
  const { title, text } = STEP_TEXT[step];

  // 비추는 곳의 자리를 재서 넘긴다. 밝은 칸과 카드를 그 자리에 맞추는 것은 guide.css가 한다
  useLayoutEffect(() => {
    const place = () => {
      const spot = document.querySelector(`[data-tour="${step}"]`)!.getBoundingClientRect();
      const { style } = rootRef.current!;
      style.setProperty("--spot-left", `${spot.left}px`);
      style.setProperty("--spot-top", `${spot.top}px`);
      style.setProperty("--spot-width", `${spot.width}px`);
      style.setProperty("--spot-height", `${spot.height}px`);
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [step]);

  return createPortal(
    <div
      ref={rootRef}
      className={`plan-tour is-${step}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="plan-tour-spot" />
      <section
        ref={panelRef}
        className="plan-tour-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="plan-tour-title"
        aria-describedby="plan-tour-text"
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        {/* 단계를 넘기면 화면 읽기 프로그램이 바뀐 글을 읽는다 */}
        <div aria-live="polite">
          <p className="plan-tour-count">
            {current + 1} / {steps.length}
          </p>
          <h2 id="plan-tour-title">{title}</h2>
          <p id="plan-tour-text" className="plan-tour-text">
            {text}
          </p>
        </div>
        <div className="plan-tour-actions">
          {last ? null : (
            <button type="button" className="plan-tour-skip" onClick={onClose}>
              건너뛰기
            </button>
          )}
          <button type="button" className="trip-primary-button" onClick={last ? onClose : () => setIndex(current + 1)}>
            {last ? "시작하기" : "다음"}
          </button>
        </div>
      </section>
    </div>,
    document.body
  );
}
