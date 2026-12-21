import { Check, Clock, MapPin, Route, type LucideIcon } from "lucide-react";

import { AiSoonBadge } from "../AiSoon";

interface PlanningStep {
  title: string;
  // AI가 하는 단계인지
  ai?: boolean;
  icon: LucideIcon;
  description: string;
  // 이 단계에서 고치거나 안내받을 수 있는 것
  features: string[];
}

// 여행을 만드는 세 단계. 이름은 일정 화면 제목 아래의 흐름 표시와 같다
const PLANNING_STEPS: PlanningStep[] = [
  {
    title: "장소 확인",
    icon: MapPin,
    description: "일차별로 갈 도시와 관광지, 숙소와 입출국 공항을 확인하고 고쳐요.",
    features: ["관광지·식당 더하기·빼기", "끌어서 순서·날짜 바꾸기", "숙소·공항 바꾸기"]
  },
  {
    title: "동선 최적화",
    ai: true,
    icon: Route,
    description:
      "AI가 하루의 관광 순서와 점심·저녁 위치를 정하고 근처 식당을 골라요. 여행 중 같은 식당은 되도록 겹치지 않게 해요.",
    features: ["이 날만 최적화", "고른 식당·머무는 시간은 그대로", "주변 식당으로 바꾸기"]
  },
  {
    title: "시간표 작성",
    icon: Clock,
    description:
      "지금 동선 그대로 실제 대중교통 경로를 조회해 이동·관람·식사 시간표를 만들어요. 영업 종료나 공항 도착 마감처럼 알아야 할 점도 알려 드려요.",
    features: ["영업 종료·식사 시간 안내", "공항 도착 마감 안내", "바뀐 날만 다시 만들기"]
  }
];

// 메인 화면의 만드는 과정: 여행이 어떤 단계로 만들어지고 단계마다 무엇을 할 수 있는지 보여 준다
export default function HowItWorks() {
  return (
    <section id="how" className="main-how" aria-labelledby="main-how-title">
      <div className="main-section-head">
        <p className="main-eyebrow">HOW IT WORKS</p>
        <h2 id="main-how-title">세 단계로 만들고, 장소와 동선은 직접 고칠 수 있어요</h2>
        <p className="main-section-lead">
          AI 최적화는 좋은 동선을 추천하고, 시간표는 지금 동선 그대로 계산해요. 최적화를 건너뛰어도 시간표를 만들 수
          있어요.
        </p>
      </div>
      <ol className="main-how-steps">
        {PLANNING_STEPS.map((step, index) => {
          const StepIcon = step.icon;
          return (
            <li key={step.title} className="main-how-step">
              <div className="main-how-step-head">
                <span className="main-how-step-number" aria-hidden="true">
                  {index + 1}
                </span>
                <h3>{step.title}</h3>
                {step.ai ? <AiSoonBadge /> : null}
                <StepIcon className="main-how-step-icon" aria-hidden="true" />
              </div>
              <p className="main-how-step-text">{step.description}</p>
              <ul className="main-how-features">
                {step.features.map((feature) => (
                  <li key={feature}>
                    <Check aria-hidden="true" />
                    {feature}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
