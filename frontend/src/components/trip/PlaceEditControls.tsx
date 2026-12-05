import type { TripPlace } from "../../types";
import StopOrderButtons from "./StopOrderButtons";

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
  // AI 계획이면 활동이 관람 시간과 동선 계산에 쓰인다고 알린다
  aiPlanned: boolean;
  onActivityChange: (activity: string) => void;
  onMove: (day: number) => void;
  onRemove: () => void;
  // 직접 일정만: 그날 안 순서 바꾸기, 관광지 주변 식당 보기
  order?: PlaceOrderControls;
  onShowNearbyRestaurants?: () => void;
}

// 장소 블록을 펼친 곳의 편집: 활동 입력(관광지만), 다른 날로 옮기기, 삭제.
// AI 계획은 그날 안의 순서를 B가 다시 정해서 순서 바꾸기가 없고, 직접 일정은 순서 바꾸기와 주변 식당 보기가 있다
export default function PlaceEditControls({
  place,
  moveTargets,
  disabled,
  aiPlanned,
  onActivityChange,
  onMove,
  onRemove,
  order,
  onShowNearbyRestaurants
}: PlaceEditControlsProps) {
  return (
    <>
      {place.kind === "restaurant" ? null : (
        <>
          <label className="trip-activity-field">
            <span>여기서 할 일</span>
            <textarea
              rows={3}
              value={place.planned_activity}
              placeholder="일반 관람"
              disabled={disabled}
              onChange={(event) => onActivityChange(event.target.value)}
            />
          </label>
          {aiPlanned ? <p className="trip-stop-help">AI가 관람 시간과 동선을 정할 때 이 내용을 참고해요.</p> : null}
        </>
      )}
      <div className="trip-stop-actions">
        {order ? <StopOrderButtons name={place.place_name} disabled={disabled} {...order} /> : null}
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
              다른 날로 옮기기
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
    </>
  );
}
