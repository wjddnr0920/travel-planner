import { isFoodPlace, MAX_ACTIVITY_LENGTH } from "../../lib/placesDraft";
import type { TripPlace } from "../../types";
import MoveDayMenu from "./MoveDayMenu";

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
  // 관광지만: 주변 식당 보기(바 포함), 주변 카페 보기
  onShowNearbyRestaurants?: () => void;
  onShowNearbyCafes?: () => void;
}

// 장소 페이지에서 장소를 펼친 곳의 편집: 활동 입력(관광지만), 주변 식당·카페 보기(관광지만), 다른 날로 옮기기, 삭제.
// 장소 페이지는 장소를 모으기만 해서 순서를 바꾸지 않는다(직접 일정은 동선 페이지에서 바꾼다)
export default function PlaceEditControls({
  place,
  moveTargets,
  disabled,
  aiPlanned,
  onActivityChange,
  onMove,
  onRemove,
  onShowNearbyRestaurants,
  onShowNearbyCafes
}: PlaceEditControlsProps) {
  return (
    <>
      {isFoodPlace(place) ? null : (
        <>
          <label className="trip-activity-field">
            <span className="trip-activity-field-head">
              여기서 할 일
              <span className="trip-activity-field-count" aria-hidden="true">
                {place.planned_activity.length}/{MAX_ACTIVITY_LENGTH}
              </span>
            </span>
            <textarea
              rows={3}
              maxLength={MAX_ACTIVITY_LENGTH}
              value={place.planned_activity}
              placeholder="비워 두면 동선을 만들 때 AI가 채워요"
              disabled={disabled}
              onChange={(event) => onActivityChange(event.target.value)}
            />
          </label>
          {aiPlanned ? <p className="trip-stop-help">AI가 관람 시간과 동선을 정할 때 이 내용을 참고해요.</p> : null}
        </>
      )}
      <div className="trip-stop-actions">
        {onShowNearbyRestaurants ? (
          <button type="button" className="trip-place-move" disabled={disabled} onClick={onShowNearbyRestaurants}>
            주변 식당 보기
          </button>
        ) : null}
        {onShowNearbyCafes ? (
          <button type="button" className="trip-place-move" disabled={disabled} onClick={onShowNearbyCafes}>
            주변 카페 보기
          </button>
        ) : null}
        {moveTargets.length > 0 ? (
          <MoveDayMenu name={place.place_name} days={moveTargets} disabled={disabled} onMove={onMove} />
        ) : null}
        <button type="button" className="trip-place-remove" disabled={disabled} onClick={onRemove}>
          삭제
        </button>
      </div>
    </>
  );
}
