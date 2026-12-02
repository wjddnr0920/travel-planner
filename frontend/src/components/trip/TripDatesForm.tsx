import { useState } from "react";

import { MAX_TRIP_DAYS } from "../../lib/placesDraft";
import { addDays, countTripDays, formatTripLength } from "../../lib/tripFormat";
import type { TripDates } from "../../types";

interface TripDatesFormProps {
  // 지금 정한 날짜. 정하지 않았으면 null
  dates: TripDates | null;
  // 지금 일정의 일차 수
  dayCount: number;
  disabled: boolean;
  onApply: (dates: TripDates) => void;
  onCancel: () => void;
}

// 직접 일정의 입국일·출국일 입력. 입출국 시각과 하루 활동 시간은 받지 않는다.
// 적용하면 일차 수가 기간에 맞춰지므로, 더하거나 지울 날을 미리 알려 준다
export default function TripDatesForm({ dates, dayCount, disabled, onApply, onCancel }: TripDatesFormProps) {
  const [entryDate, setEntryDate] = useState(dates?.entry_date ?? "");
  const [departureDate, setDepartureDate] = useState(dates?.departure_date ?? "");

  const length = entryDate && departureDate ? countTripDays(entryDate, departureDate) : null;
  const error =
    length === null
      ? null
      : length < 1
        ? "출국일은 입국일보다 앞일 수 없어요."
        : length > MAX_TRIP_DAYS
          ? `여행 기간은 최대 ${MAX_TRIP_DAYS - 1}박 ${MAX_TRIP_DAYS}일이에요.`
          : null;

  function describeLength(days: number): string {
    if (days > dayCount) {
      return `${formatTripLength(days)} · 맨 뒤에 빈 날 ${days - dayCount}일을 더해요`;
    }
    if (days < dayCount) {
      return `${formatTripLength(days)} · 맨 뒤 ${dayCount - days}일을 지워요`;
    }
    return formatTripLength(days);
  }

  function changeEntryDate(value: string) {
    setEntryDate(value);
    // 출국일을 아직 고르지 않았으면 지금 일차 수만큼의 기간으로 채운다
    if (value && !departureDate) {
      setDepartureDate(addDays(value, dayCount - 1));
    }
  }

  return (
    <div className="trip-dates-form">
      <div className="trip-dates-fields">
        <label className="trip-dates-field">
          <span>입국일</span>
          <input type="date" value={entryDate} onChange={(event) => changeEntryDate(event.target.value)} />
        </label>
        <label className="trip-dates-field">
          <span>출국일</span>
          <input
            type="date"
            value={departureDate}
            min={entryDate || undefined}
            max={entryDate ? addDays(entryDate, MAX_TRIP_DAYS - 1) : undefined}
            onChange={(event) => setDepartureDate(event.target.value)}
          />
        </label>
      </div>
      {error ? <p className="trip-dates-message is-error">{error}</p> : null}
      {length !== null && !error ? <p className="trip-dates-message">{describeLength(length)}</p> : null}
      <div className="trip-dates-actions">
        <button type="button" className="trip-secondary-button" onClick={onCancel}>
          취소
        </button>
        <button
          type="button"
          className="trip-primary-button"
          disabled={disabled || length === null || error !== null}
          onClick={() => onApply({ entry_date: entryDate, departure_date: departureDate })}
        >
          적용
        </button>
      </div>
    </div>
  );
}
