import type { TripPlace } from "../../types";

// 그날 안에서 한 칸씩 옮기기(직접 일정)
interface PlaceOrderControls {
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoveUp: () => void;
  onMoveDown: () => void;
}

interface PlaceEditControlsProps {
  place: TripPlace;
  // 옮길 수 있는 다른 날(이동만 하는 날 제외)
  moveTargets: number[];
  disabled: boolean;
  onActivityChange: (activity: string) => void;
  onMove: (day: number) => void;
  onRemove: () => void;
  // 직접 일정만: 그날 안 순서 바꾸기, 관광지 주변 식당 보기
  order?: PlaceOrderControls;
  onShowNearbyRestaurants?: () => void;
}

// 장소 카드의 편집: 활동 입력(관광지만), 다른 날로 옮기기, 삭제.
// AI 계획은 그날 안의 순서를 B가 다시 정해서 순서 바꾸기가 없고, 직접 일정은 순서 바꾸기와 주변 식당 보기가 있다
export default function PlaceEditControls({
  place,
  moveTargets,
  disabled,
  onActivityChange,
  onMove,
  onRemove,
  order,
  onShowNearbyRestaurants
}: PlaceEditControlsProps) {
  return (
    <div className="trip-place-edit">
      {place.kind === "restaurant" ? null : (
        <label className="trip-activity-field">
          <span>활동</span>
          <input
            type="text"
            value={place.planned_activity}
            placeholder="일반 관람"
            disabled={disabled}
            onChange={(event) => onActivityChange(event.target.value)}
          />
        </label>
      )}
      <div className="trip-place-actions">
        {order ? (
          <>
            <button
              type="button"
              className="trip-day-move-button"
              disabled={disabled || !order.canMoveUp}
              aria-label={`${place.place_name} 한 칸 앞으로`}
              onClick={order.onMoveUp}
            >
              ↑
            </button>
            <button
              type="button"
              className="trip-day-move-button"
              disabled={disabled || !order.canMoveDown}
              aria-label={`${place.place_name} 한 칸 뒤로`}
              onClick={order.onMoveDown}
            >
              ↓
            </button>
          </>
        ) : null}
        {onShowNearbyRestaurants ? (
          <button type="button" className="trip-place-move" disabled={disabled} onClick={onShowNearbyRestaurants}>
            주변 식당 보기
          </button>
        ) : null}
        {moveTargets.length > 0 ? (
          <select
            className="trip-place-move"
            value=""
            disabled={disabled}
            aria-label={`${place.place_name} 다른 날로 옮기기`}
            onChange={(event) => onMove(Number(event.target.value))}
          >
            <option value="" disabled>
              다른 날로
            </option>
            {moveTargets.map((day) => (
              <option key={day} value={day}>
                {day}일차로 옮기기
              </option>
            ))}
          </select>
        ) : null}
        <button type="button" className="trip-place-remove" disabled={disabled} onClick={onRemove}>
          삭제
        </button>
      </div>
    </div>
  );
}
