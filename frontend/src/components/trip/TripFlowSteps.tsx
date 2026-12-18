import { Check } from "lucide-react";

// 여행을 만드는 흐름. 여행 제목 아래에 한 줄로 두고 지금 차례인 단계를 표시한다
const STEPS = ["장소 확인", "동선 최적화", "시간표 작성"];

interface TripFlowStepsProps {
  // 지금 차례인 단계(0부터). 모두 끝났으면 단계 수와 같다
  current: number;
  // AI로 동선을 최적화했는지. 하지 않고 시간표로 넘어갔으면 동선 최적화는 끝난 것으로 표시하지 않는다
  aiRouted: boolean;
}

// 장소 확인 → 동선 최적화 → 시간표 작성. 끝난 단계는 체크, 지금 단계는 파랗게, 남은 단계는 흐리게 둔다
export default function TripFlowSteps({ current, aiRouted }: TripFlowStepsProps) {
  return (
    <ol className="trip-flow-steps" aria-label="여행 만드는 순서">
      {STEPS.map((label, index) => {
        const done = index < current && (index !== 1 || aiRouted);
        return (
          <li
            key={label}
            className={`trip-flow-step ${index === current ? "is-current" : done ? "is-done" : ""}`.trim()}
            aria-current={index === current ? "step" : undefined}
          >
            <span className="trip-flow-step-mark" aria-hidden="true">
              {done ? <Check strokeWidth={3.2} /> : index + 1}
            </span>
            {label}
          </li>
        );
      })}
    </ol>
  );
}
