import { useState } from "react";

import DateRangeCalendar, { rangePickHint } from "../DateRangeCalendar";
import DateRangeField from "../DateRangeField";
import { MAX_TRIP_DAYS } from "../../lib/placesDraft";
import { countTripDays } from "../../lib/tripFormat";
import type { TripDates } from "../../types";

interface TripDatesFormProps {
  // 창 위에 보여 줄 안내(AI 동선이 있는 직접 일정: 날짜를 바꾸면 지워진다)
  notice?: string;
  // 지금 정한 날짜. 정하지 않았으면 null
  dates: TripDates | null;
  // 지금 일정의 일차 수
  dayCount: number;
  disabled: boolean;
  onApply: (dates: TripDates) => void;
  onCancel: () => void;
}

// 직접 일정의 입국일·출국일 입력. 입출국 시각과 하루 활동 시간은 받지 않는다.
// 여행 정보 입력과 같은 날짜 칸과 기간 달력을 쓰고, 좁은 패널이라 달력은 한 달씩 넘겨 본다.
// 적용하면 일차 수가 기간에 맞춰지므로, 더하거나 지울 날을 미리 알려 준다
export default function TripDatesForm({ notice, dates, dayCount, disabled, onApply, onCancel }: TripDatesFormProps) {
  const [entryDate, setEntryDate] = useState(dates?.entry_date ?? "");
  const [departureDate, setDepartureDate] = useState(dates?.departure_date ?? "");

  const pickingDeparture = entryDate !== "" && departureDate === "";
  const length = entryDate && departureDate ? countTripDays(entryDate, departureDate) : null;

  let message = rangePickHint(pickingDeparture, MAX_TRIP_DAYS);
  let messageTone = "";
  if (length !== null && length > dayCount) {
    message = `맨 뒤에 빈 날 ${length - dayCount}일을 더해요.`;
    messageTone = "is-strong";
  } else if (length !== null && length < dayCount) {
    message = `맨 뒤 ${dayCount - length}일을 지워요.`;
    messageTone = "is-warning";
  }

  return (
    <div className="trip-dates-form">
      {notice ? <p className="trip-dates-notice">{notice}</p> : null}
      <DateRangeField entryDate={entryDate} departureDate={departureDate} active />
      <div className="date-range-panel">
        <DateRangeCalendar
          months={1}
          maxDays={MAX_TRIP_DAYS}
          entryDate={entryDate}
          departureDate={departureDate}
          onChange={(nextEntryDate, nextDepartureDate) => {
            setEntryDate(nextEntryDate);
            setDepartureDate(nextDepartureDate);
          }}
        />
        <div className="date-range-panel-footer">
          <p className={`date-range-panel-message ${messageTone}`.trim()}>{message}</p>
          <div className="trip-dates-actions">
            <button type="button" className="trip-secondary-button" onClick={onCancel}>
              취소
            </button>
            <button
              type="button"
              className="trip-primary-button"
              disabled={disabled || length === null}
              onClick={() => onApply({ entry_date: entryDate, departure_date: departureDate })}
            >
              적용
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
