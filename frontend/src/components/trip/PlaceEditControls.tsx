import type { TripPlace } from "../../types";

interface PlaceEditControlsProps {
  place: TripPlace;
  // 옮길 수 있는 다른 날(이동만 하는 날 제외)
  moveTargets: number[];
  disabled: boolean;
  onActivityChange: (activity: string) => void;
  onMove: (day: number) => void;
  onRemove: () => void;
}

// 관광지 카드의 편집: 활동 입력, 다른 날로 옮기기, 삭제. 그날 안의 순서는 B가 다시 정해서 순서 바꾸기는 없다
export default function PlaceEditControls({
  place,
  moveTargets,
  disabled,
  onActivityChange,
  onMove,
  onRemove
}: PlaceEditControlsProps) {
  return (
    <div className="trip-place-edit">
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
      <div className="trip-place-actions">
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
