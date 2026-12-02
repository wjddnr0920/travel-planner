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

interface MealEditControlsProps {
  // 점심·저녁
  mealLabel: string;
  options: MealPositionOption[];
  // 지금 위치의 key
  value: string;
  hasRestaurant: boolean;
  disabled: boolean;
  onMove: (option: MealPositionOption) => void;
  onPickRestaurant: () => void;
}

// 동선의 식사 카드 편집: 어느 장소 근처에서 그 장소를 보기 전·본 뒤에 먹을지 고르고, 식당 고르기 창을 연다
export function MealEditControls({
  mealLabel,
  options,
  value,
  hasRestaurant,
  disabled,
  onMove,
  onPickRestaurant
}: MealEditControlsProps) {
  return (
    <div className="trip-meal-edit">
      <label className="trip-meal-position">
        <span>위치</span>
        <select
          value={value}
          disabled={disabled}
          aria-label={`${mealLabel} 위치 바꾸기`}
          onChange={(event) => onMove(options.find((option) => option.key === event.target.value)!)}
        >
          {options.map((option) => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <div className="trip-place-actions">
        <button type="button" className="trip-place-move" disabled={disabled} onClick={onPickRestaurant}>
          {hasRestaurant ? "식당 바꾸기" : "식당 고르기"}
        </button>
      </div>
    </div>
  );
}
