import type { ReactNode } from "react";

import { formatDays } from "../../lib/tripFormat";

// 확정하면 다음 단계를 다시 만들 날. next는 다시 만드는 다음 단계 결과(예: "동선을").
// 다음 단계 결과가 아직 없어 모든 날을 처음 만들 때(changedDays가 null)는 안내하지 않는다
export function changedDaysText(changedDays: number[] | null, next: string): string | null {
  if (changedDays === null) {
    return null;
  }
  return changedDays.length > 0
    ? `확정하면 ${formatDays(changedDays)}만 ${next} 다시 만들어요.`
    : `바뀐 날이 없어 ${next} 다시 만들지 않고 넘어가요.`;
}

interface TripReviewBarProps {
  message: string;
  // 안내 아래에 덧붙이는 줄(다시 만들 날, 저장할 때 주의할 점). 없는 줄은 null
  notes: Array<string | null>;
  // 저장·확정 버튼
  children: ReactNode;
}

// 확인을 기다리는 단계의 안내와 저장·확정 버튼
export default function TripReviewBar({ message, notes, children }: TripReviewBarProps) {
  return (
    <section className="trip-review-bar">
      <div className="trip-review-text">
        <p>{message}</p>
        {notes.map((note) =>
          note ? (
            <p key={note} className="trip-review-changed">
              {note}
            </p>
          ) : null
        )}
      </div>
      <div className="trip-review-actions">{children}</div>
    </section>
  );
}
