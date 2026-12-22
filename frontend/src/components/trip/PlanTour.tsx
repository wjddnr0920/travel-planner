import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

import type { CardGuideName } from "../../lib/guides";
import { useDrawerKeyboard } from "../../lib/useDrawerKeyboard";

// 비추는 곳. 지도 위: 검색창, 식당 버튼. 사이드바: 날짜·숙소·공항 칸, 시간표 버튼.
// 방금 넣은 카드: 접은 관광지·식당 카드, 머무는 시간, 주변 식당·카페 버튼, 식당 바꾸기 버튼
export type TourStep =
  | "search"
  | "restaurants"
  | "info"
  | "schedule"
  | "place-card"
  | "stay"
  | "nearby"
  | "meal-card"
  | "change-meal";

// 관광지·식당을 처음 넣었을 때의 단계. 첫 단계는 접은 카드를, 그 뒤로는 펼친 카드의 안을 비춘다
export const CARD_TOURS: Record<CardGuideName, TourStep[]> = {
  placeCard: ["place-card", "stay", "nearby"],
  mealCard: ["meal-card", "change-meal"]
};

// 안내하는 카드. 안내를 보는 동안에는 하나뿐이다
const NEW_CARD = ".trip-stop.is-new";

interface TourStepInfo {
  // 비추는 곳(data-tour를 붙인 자리)
  spot: string;
  // 사이드바를 움직여 가운데에 보여 줄 것. 늘 보이는 곳이면 없다
  reveal?: string;
  title: string;
  text: string;
}

const STEPS: Record<TourStep, TourStepInfo> = {
  search: {
    spot: '[data-tour="search"]',
    title: "가고 싶은 곳 찾기",
    text: "검색한 곳을 일정에 바로 담아요."
  },
  restaurants: {
    spot: '[data-tour="restaurants"]',
    title: "여행자가 다녀온 식당",
    text: "버튼을 켜면 지도에 나와요."
  },
  info: {
    spot: '[data-tour="info"]',
    reveal: '[data-tour="info"]',
    title: "날짜·숙소·공항 정하기",
    text: "시간표를 만들기 전까지 정하면 돼요."
  },
  schedule: {
    spot: '[data-tour="schedule"]',
    title: "마지막은 시간표",
    text: "담은 순서대로 대중교통 시간까지 넣은 시간표를 만들어요."
  },
  "place-card": {
    spot: `${NEW_CARD} [data-tour="card"]`,
    reveal: NEW_CARD,
    title: "카드를 눌러 펼치기",
    text: "머무는 시간과 할 일을 정할 수 있어요."
  },
  stay: {
    spot: `${NEW_CARD} [data-tour="stay"]`,
    reveal: NEW_CARD,
    title: "머무는 시간",
    text: "정한 시간만큼 시간표에 들어가요."
  },
  nearby: {
    spot: `${NEW_CARD} [data-tour="nearby"]`,
    reveal: NEW_CARD,
    title: "주변 식당·카페",
    text: "이 장소에서 가까운 곳을 바로 담아요."
  },
  "meal-card": {
    spot: `${NEW_CARD} [data-tour="card"]`,
    reveal: NEW_CARD,
    title: "카드를 눌러 펼치기",
    text: "머무는 시간과 식당을 바꿀 수 있어요."
  },
  "change-meal": {
    spot: `${NEW_CARD} [data-tour="change-meal"]`,
    reveal: NEW_CARD,
    title: "식당 바꾸기",
    text: "가까운 식당을 후기와 함께 보고 골라요."
  }
};

interface PlanTourProps {
  // 차례로 비출 곳. 지금 화면에 있는 것만 넘긴다
  steps: TourStep[];
  // 지금 몇 번째 단계인지(0부터)
  index: number;
  // 마지막 단계의 버튼 글
  endLabel: string;
  onMove: (index: number) => void;
  onClose: () => void;
}

// 일정 화면의 단계별 안내. 화면을 어둡게 하고 쓸 곳을 하나씩 밝게 비춘다.
// [건너뛰기]·마지막 버튼·어두운 곳·Esc로 닫는다
export default function PlanTour({ steps, index, endLabel, onMove, onClose }: PlanTourProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const { panelRef, onKeyDown } = useDrawerKeyboard({ open: true, onClose });
  // 저장·만들기를 누르고 답이 오기 전에 [도움말]을 열었으면, 보는 동안 시간표 버튼이 사라져 단계가 줄어들 수 있다
  const current = Math.min(index, steps.length - 1);
  const step = steps[current];
  const last = current === steps.length - 1;
  const { spot, reveal, title, text } = STEPS[step];
  const next = last ? onClose : () => onMove(current + 1);
  // 카드를 누르라고 안내하는 단계에서는 밝은 카드를 눌러도 다음 단계로 넘어가며 펼쳐진다
  const pressable = step === "place-card" || step === "meal-card";

  useLayoutEffect(() => {
    if (reveal === undefined) {
      return;
    }
    const target = document.querySelector(reveal)!;
    const sidebar = target.closest(".plan-sidebar")!;
    const { scrollTop } = sidebar;
    target.scrollIntoView({ block: "center" });
    if (step !== "info") {
      return;
    }
    // 아래쪽을 보다가 [도움말]을 눌렀으면, 이 단계를 떠날 때 보던 위치로 되돌린다
    return () => {
      sidebar.scrollTop = scrollTop;
    };
  }, [step, reveal]);

  // 비추는 곳의 자리를 재서 넘긴다. 밝은 칸과 카드를 그 자리에 맞추는 것은 guide.css가 한다.
  // 보는 동안 창 크기가 바뀌거나 카드 사진이 늦게 떠서 자리가 움직여도 따라가게 매 프레임 잰다
  useLayoutEffect(() => {
    let frame = 0;
    const place = () => {
      const { left, top, width, height } = document.querySelector(spot)!.getBoundingClientRect();
      const { style } = rootRef.current!;
      style.setProperty("--spot-left", `${left}px`);
      style.setProperty("--spot-top", `${top}px`);
      style.setProperty("--spot-width", `${width}px`);
      style.setProperty("--spot-height", `${height}px`);
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [spot]);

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
      {pressable ? (
        // 눌러도 키보드 초점은 안내 카드에 남긴다
        <div className="plan-tour-spot is-pressable" onMouseDown={(event) => event.preventDefault()} onClick={next} />
      ) : (
        <div className="plan-tour-spot" />
      )}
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
          <button type="button" className="trip-primary-button" onClick={next}>
            {last ? endLabel : "다음"}
          </button>
        </div>
      </section>
    </div>,
    document.body
  );
}
