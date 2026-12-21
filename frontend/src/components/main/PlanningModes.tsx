import { ArrowRight, Check, PencilLine, Sparkles, type LucideIcon } from "lucide-react";

import { AI_ENABLED } from "../../lib/aiFeatures";
import { AiSoonBadge } from "../AiSoon";

interface PlanningMode {
  tone: "ai" | "manual";
  title: string;
  icon: LucideIcon;
  description: string;
  points: string[];
}

// 이름은 내 여행 카드의 일정 종류(AI 추천 일정·직접 만드는 일정)와 같다
const PLANNING_MODES: PlanningMode[] = [
  {
    tone: "ai",
    title: "AI 추천 일정",
    icon: Sparkles,
    description:
      "입출국 날짜·시각과 여행 스타일·페이스를 알려 주세요. AI가 장소를 골라 드리고, 동선 최적화와 시간표 작성으로 이어 가요.",
    points: ["가고 싶은 곳과 예약한 숙소를 넣을 수 있어요", "공항을 고르지 않으면 여행 지역에 맞춰 정해요"]
  },
  {
    tone: "manual",
    title: "직접 만드는 일정",
    icon: PencilLine,
    description: "지역만 고르면 바로 시작해요. 지도에서 관광지와 주변 식당을 골라 일차별로 채워요.",
    points: [
      "날짜·숙소·공항은 나중에 정해도 돼요",
      "고른 장소 주변 식당을 지도에서 볼 수 있어요",
      AI_ENABLED
        ? "동선은 직접 짜거나 AI로 최적화하고, 그 동선으로 시간표를 만들어요"
        : "동선을 직접 짜고, 그 동선으로 시간표를 만들어요"
    ]
  }
];

interface PlanningModesProps {
  // 히어로의 지역 검색창으로 옮겨 간다. 만들 방법은 여행지 선택 화면에서 고른다
  onStart: () => void;
}

// 메인 화면의 두 가지 방법: AI 추천 일정과 직접 만드는 일정을 비교한다
export default function PlanningModes({ onStart }: PlanningModesProps) {
  return (
    <section className="main-modes" aria-labelledby="main-modes-title">
      <div className="main-section-head">
        <p className="main-eyebrow">TWO WAYS</p>
        <h2 id="main-modes-title">AI에게 맡기거나, 직접 짜거나</h2>
      </div>
      <div className="main-mode-list">
        {PLANNING_MODES.map((mode) => {
          const ModeIcon = mode.icon;
          return (
            <article key={mode.tone} className={`main-mode-card main-mode-card--${mode.tone}`}>
              <span className="main-mode-icon">
                <ModeIcon aria-hidden="true" />
              </span>
              <div className="main-mode-copy">
                <h3>
                  {mode.title}
                  {mode.tone === "ai" ? <AiSoonBadge /> : null}
                </h3>
                <p>{mode.description}</p>
              </div>
              <ul className="main-mode-points">
                {mode.points.map((point) => (
                  <li key={point}>
                    <Check aria-hidden="true" />
                    {point}
                  </li>
                ))}
              </ul>
            </article>
          );
        })}
      </div>
      <div className="main-modes-start">
        <button type="button" className="main-modes-start-button" onClick={onStart}>
          지역 고르고 시작하기
          <ArrowRight aria-hidden="true" />
        </button>
        <p>
          {AI_ENABLED ? "지역을 고르면 두 방법 중 하나를 고를 수 있어요." : "지금은 직접 만드는 일정을 시작할 수 있어요."}
        </p>
      </div>
    </section>
  );
}
