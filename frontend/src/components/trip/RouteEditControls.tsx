import { Check } from "lucide-react";

import type { MealPlaceOption, MealSide } from "../../lib/routesDraft";
import { formatDistance } from "../../lib/tripFormat";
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

interface MealPlaceChoiceProps {
  options: MealPlaceOption[];
  disabled: boolean;
  onChoose: (side: MealSide) => void;
}

// 동선의 식사 블록을 펼친 곳의 어디서 먹을까요: 식사 자리 앞뒤 두 장소 중 고른다. 늘 한 줄에 하나씩(위가 앞 장소) 두고,
// 숙소는 '숙소'라고 쓰며, 식당이 있으면 거기서 식당까지의 거리를 함께 보여 준다
export function MealPlaceChoice({ options, disabled, onChoose }: MealPlaceChoiceProps) {
  return (
    <div className="trip-meal-place" role="group" aria-label="어디서 먹을까요?">
      <span className="trip-meal-place-label">어디서 먹을까요?</span>
      {options.map((option) => (
        <button
          key={option.side}
          type="button"
          className="trip-meal-place-option"
          aria-pressed={option.chosen}
          disabled={disabled || option.blocked}
          onClick={() => {
            if (!option.chosen) {
              onChoose(option.side);
            }
          }}
        >
          {option.chosen ? <Check aria-hidden="true" strokeWidth={3} /> : null}
          {option.place.place_type === "hotel" ? "숙소" : option.place.place_name} 근처
          {option.distanceM !== null ? (
            <span className="trip-meal-place-distance">· {formatDistance(option.distanceM)}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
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
