import type { ReactNode } from "react";

import { formatDays } from "../../lib/tripFormat";
import ReloadButton from "../ReloadButton";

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

interface TripActionErrorProps {
  message: string;
  // 불러오지 못한 이유면 옆에 [다시 불러오기]를 둔다
  onReload?: () => void;
}

// 여행 화면에서 저장·확정하지 못했거나 불러오지 못한 이유 한 칸
export function TripActionError({ message, onReload }: TripActionErrorProps) {
  return onReload ? (
    <div className="trip-action-error has-reload" role="alert">
      <span>{message}</span>
      <ReloadButton compact onClick={onReload} />
    </div>
  ) : (
    <p className="trip-action-error" role="alert">
      {message}
    </p>
  );
}

interface StickyReviewBarProps {
  // 막대 아래에 보여 줄 이유(저장·확정하지 못함, 장소를 넣지 못함). 없는 것은 null
  errors: Array<string | null>;
  // 이유가 불러오지 못한 것이면 다시 불러온다
  onReload?: () => void;
  // 확정 막대. 저장하거나 확정할 것이 없으면 없다
  children?: ReactNode;
}

// 사이드바를 내려도 위에 붙어 따라오는 자리: 확정 막대와, 버튼을 누른 자리에서 바로 보이게 그 아래에 두는 이유.
// 막대가 없어도(시간표 페이지, 실행 중·실패) 이유가 있으면 이유만 보여 준다
export function StickyReviewBar({ errors, onReload, children }: StickyReviewBarProps) {
  const reasons = errors.filter((error) => error !== null);
  if (!children && reasons.length === 0) {
    return null;
  }
  return (
    <div className="trip-edit-sticky">
      {children}
      {reasons.map((reason) => (
        <TripActionError key={reason} message={reason} onReload={onReload} />
      ))}
    </div>
  );
}

const OVERWRITE_QUESTION = "다른 탭에서 바꾼 내용이 사라져요. 내 편집으로 저장할까요?";

interface ConflictReviewBarProps {
  // 저장·확정 요청이 처리 중인지
  pending: boolean;
  // 내 편집을 버리고 바뀐 여행으로 맞춘다
  onReload: () => void;
  // 확인 창을 거친 뒤 내 편집을 최신 버전 위에 저장한다
  onOverwrite: () => void;
}

// 고친 것이 있는데 다른 곳(다른 탭)에서 여행이 바뀌었을 때 [저장] 대신 보여 주는 안내와 버튼
export function ConflictReviewBar({ pending, onReload, onOverwrite }: ConflictReviewBarProps) {
  return (
    <TripReviewBar message="다른 탭에서 이 여행이 바뀌었어요." notes={[]}>
      <button type="button" className="trip-primary-button" disabled={pending} onClick={onReload}>
        최신으로 다시 불러오기
      </button>
      <button
        type="button"
        className="trip-secondary-button"
        disabled={pending}
        onClick={() => {
          if (window.confirm(OVERWRITE_QUESTION)) {
            onOverwrite();
          }
        }}
      >
        내 편집으로 덮어쓰기
      </button>
    </TripReviewBar>
  );
}
