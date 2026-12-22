import { ChevronDown, Coffee, Ellipsis, Trash2, Utensils } from "lucide-react";

import { AI_ENABLED } from "../../lib/aiFeatures";
import { MAX_ACTIVITY_LENGTH, STAY_CHOICES } from "../../lib/itinerary";
import { formatMinutes } from "../../lib/tripFormat";
import type { VisitStop } from "../../types";
import PopupMenu, { type PopupMenuItem } from "./PopupMenu";

interface StayFieldProps {
  name: string;
  minutes: number;
  disabled: boolean;
  onChange: (minutes: number) => void;
}

// 머무는 시간. 시간표는 이 시간으로 만든다. AI가 정한 시간이 목록에 없으면(예: 1시간 10분) 그 자리에 끼워 보여 준다
function StayField({ name, minutes, disabled, onChange }: StayFieldProps) {
  const choices = STAY_CHOICES.includes(minutes) ? STAY_CHOICES : [...STAY_CHOICES, minutes].sort((a, b) => a - b);
  return (
    <div className="trip-stay-field" data-tour="stay">
      <span className="trip-stay-label">머무는 시간</span>
      <PopupMenu
        className="trip-stay-button"
        buttonLabel={`${name} 머무는 시간 ${formatMinutes(minutes)}`}
        menuLabel={`${name} 머무는 시간`}
        align="right"
        disabled={disabled}
        groups={[
          choices.map((choice) => ({
            label: formatMinutes(choice),
            current: choice === minutes,
            onSelect: () => onChange(choice)
          }))
        ]}
      >
        {formatMinutes(minutes)}
        <ChevronDown aria-hidden="true" />
      </PopupMenu>
    </div>
  );
}

interface StopMenuProps {
  name: string;
  // 옮길 수 있는 다른 날
  moves: PopupMenuItem[];
  disabled: boolean;
  onRemove: () => void;
}

// 카드 오른쪽 아래: 삭제와 ⋯(다른 날로 옮기기). 옮길 수 있는 날이 없으면 ⋯는 두지 않는다
function StopMenu({ name, moves, disabled, onRemove }: StopMenuProps) {
  return (
    <>
      <button
        type="button"
        className="trip-place-remove trip-remove-button"
        disabled={disabled}
        aria-label={`${name} 삭제`}
        onClick={onRemove}
      >
        <Trash2 aria-hidden="true" />
        삭제
      </button>
      {moves.length > 0 ? (
        <PopupMenu
          className="trip-more-button"
          buttonLabel={`${name} 다른 날로 옮기기`}
          menuLabel={`${name} 옮길 날`}
          align="right"
          disabled={disabled}
          groups={[moves]}
        >
          <Ellipsis aria-hidden="true" strokeWidth={2.6} />
        </PopupMenu>
      ) : null}
    </>
  );
}

interface VisitControlsProps extends Omit<StayFieldProps, "name" | "minutes" | "onChange">, Omit<StopMenuProps, "name"> {
  stop: VisitStop;
  onStayChange: (minutes: number) => void;
  onActivityChange: (activity: string) => void;
  onShowNearbyRestaurants: () => void;
  onShowNearbyCafes: () => void;
}

// 들를 곳 카드를 펼친 곳: 머무는 시간, 할 일(관광지만), 주변 식당·카페(관광지만), 삭제, ⋯
export function VisitControls({
  stop,
  disabled,
  onStayChange,
  onActivityChange,
  onShowNearbyRestaurants,
  onShowNearbyCafes,
  ...menu
}: VisitControlsProps) {
  const attraction = stop.kind === "attraction";
  return (
    <>
      <StayField name={stop.place_name} minutes={stop.stay.minutes} disabled={disabled} onChange={onStayChange} />
      {attraction ? (
        <label className="trip-activity-field">
          <span className="trip-activity-field-head">
            여기서 할 일
            <span className="trip-activity-field-count" aria-hidden="true">
              {stop.planned_activity.length}/{MAX_ACTIVITY_LENGTH}
            </span>
          </span>
          <textarea
            rows={3}
            maxLength={MAX_ACTIVITY_LENGTH}
            value={stop.planned_activity}
            placeholder={AI_ENABLED ? "비워 두면 동선을 만들 때 AI가 채워요" : "예: 전망대에서 야경 보기"}
            disabled={disabled}
            onChange={(event) => onActivityChange(event.target.value)}
          />
        </label>
      ) : null}
      <div className="trip-stop-tools">
        {attraction ? (
          <div className="trip-near-tools" data-tour="nearby">
            <button type="button" className="trip-place-move trip-near-button" disabled={disabled} onClick={onShowNearbyRestaurants}>
              <Utensils aria-hidden="true" />
              주변 식당
            </button>
            <button type="button" className="trip-place-move trip-near-button" disabled={disabled} onClick={onShowNearbyCafes}>
              <Coffee aria-hidden="true" />
              주변 카페
            </button>
          </div>
        ) : null}
        <StopMenu name={stop.place_name} disabled={disabled} {...menu} />
      </div>
    </>
  );
}

interface MealControlsProps extends Omit<StayFieldProps, "minutes" | "onChange">, StopMenuProps {
  minutes: number;
  // 어디 근처인지(예: "구시다 신사에서 640m"). 숙소·공항을 정하지 않은 빈 날이면 없다
  nearText: string | null;
  hasRestaurant: boolean;
  onStayChange: (minutes: number) => void;
  onPickRestaurant: () => void;
}

// 점심·저녁 카드를 펼친 곳: 머무는 시간, 가까운 장소, 식당 바꾸기, 삭제, ⋯
export function MealControls({
  name,
  minutes,
  nearText,
  hasRestaurant,
  disabled,
  onStayChange,
  onPickRestaurant,
  ...menu
}: MealControlsProps) {
  return (
    <>
      <StayField name={name} minutes={minutes} disabled={disabled} onChange={onStayChange} />
      {nearText ? <p className="trip-stop-text">{nearText}</p> : null}
      <div className="trip-stop-tools">
        <button
          type="button"
          className="trip-place-move trip-stop-primary"
          disabled={disabled}
          data-tour="change-meal"
          onClick={onPickRestaurant}
        >
          {hasRestaurant ? "식당 바꾸기" : "식당 고르기"}
        </button>
        <StopMenu name={name} disabled={disabled} {...menu} />
      </div>
    </>
  );
}
