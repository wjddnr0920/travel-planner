import type { MealPositionOption } from "../../lib/routesDraft";

interface VisitEditControlsProps {
  placeName: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  disabled: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onExclude: () => void;
}

// 동선의 관광지 카드 편집: 방문 순서를 한 칸씩 옮기기, 동선에서 빼기
export function VisitEditControls({
  placeName,
  canMoveUp,
  canMoveDown,
  disabled,
  onMoveUp,
  onMoveDown,
  onExclude
}: VisitEditControlsProps) {
  return (
    <div className="trip-place-actions">
      <button
        type="button"
        className="trip-day-move-button"
        disabled={disabled || !canMoveUp}
        aria-label={`${placeName} 한 칸 앞으로`}
        onClick={onMoveUp}
      >
        ↑
      </button>
      <button
        type="button"
        className="trip-day-move-button"
        disabled={disabled || !canMoveDown}
        aria-label={`${placeName} 한 칸 뒤로`}
        onClick={onMoveDown}
      >
        ↓
      </button>
      <button type="button" className="trip-place-remove" disabled={disabled} onClick={onExclude}>
        빼기
      </button>
    </div>
  );
}

interface MealPositionSelectProps {
  // 점심·저녁
  mealLabel: string;
  options: MealPositionOption[];
  // 지금 위치의 key
  value: string;
  disabled: boolean;
  onChange: (option: MealPositionOption) => void;
}

// 동선의 식사 카드 편집: 어느 장소 근처에서, 그 장소를 보기 전·본 뒤에 먹을지 고른다
export function MealPositionSelect({ mealLabel, options, value, disabled, onChange }: MealPositionSelectProps) {
  return (
    <label className="trip-meal-position">
      <span>위치</span>
      <select
        value={value}
        disabled={disabled}
        aria-label={`${mealLabel} 위치 바꾸기`}
        onChange={(event) => onChange(options.find((option) => option.key === event.target.value)!)}
      >
        {options.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
