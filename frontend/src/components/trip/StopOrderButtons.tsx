import { ArrowDown, ArrowUp } from "lucide-react";

interface StopOrderButtonsProps {
  // 옮길 블록의 이름(관광지·식당 이름, 점심·저녁)
  name: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  disabled: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
}

// 블록을 그날 순서에서 한 칸 앞이나 뒤로 옮기는 버튼
export default function StopOrderButtons({ name, canMoveUp, canMoveDown, disabled, onMoveUp, onMoveDown }: StopOrderButtonsProps) {
  return (
    <div className="trip-stop-order">
      <button
        type="button"
        className="trip-place-move"
        disabled={disabled || !canMoveUp}
        aria-label={`${name} 한 칸 앞으로`}
        onClick={onMoveUp}
      >
        <ArrowUp aria-hidden="true" />
        앞으로
      </button>
      <button
        type="button"
        className="trip-place-move"
        disabled={disabled || !canMoveDown}
        aria-label={`${name} 한 칸 뒤로`}
        onClick={onMoveDown}
      >
        <ArrowDown aria-hidden="true" />
        뒤로
      </button>
    </div>
  );
}
