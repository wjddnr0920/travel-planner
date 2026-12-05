import StopOrderButtons from "./StopOrderButtons";

interface VisitEditControlsProps {
  placeName: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  disabled: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onExclude: () => void;
}

// 동선의 관광지 블록을 펼친 곳의 편집: 방문 순서를 한 칸씩 옮기기, 동선에서 빼기
export function VisitEditControls({ placeName, onExclude, ...order }: VisitEditControlsProps) {
  return (
    <div className="trip-stop-actions">
      <StopOrderButtons name={placeName} {...order} />
      <button type="button" className="trip-place-remove" disabled={order.disabled} onClick={onExclude}>
        동선에서 빼기
      </button>
    </div>
  );
}

interface MealEditControlsProps {
  // 점심·저녁
  mealLabel: string;
  hasRestaurant: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  disabled: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onPickRestaurant: () => void;
}

// 동선의 식사 블록을 펼친 곳의 편집: 식당 고르기 창을 열고, 식사를 관광지 하나만큼 앞이나 뒤로 옮긴다
export function MealEditControls({ mealLabel, hasRestaurant, onPickRestaurant, ...order }: MealEditControlsProps) {
  return (
    <div className="trip-stop-actions">
      <button type="button" className="trip-place-move trip-stop-primary" disabled={order.disabled} onClick={onPickRestaurant}>
        {hasRestaurant ? "식당 바꾸기" : "식당 고르기"}
      </button>
      <StopOrderButtons name={mealLabel} {...order} />
    </div>
  );
}
