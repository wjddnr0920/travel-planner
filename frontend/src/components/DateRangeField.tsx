import { ArrowRight, CalendarDays, ChevronDown } from "lucide-react";

import { countTripDays, formatTripDateLong, formatTripLength } from "../lib/tripFormat";

interface DatePartProps {
  label: string;
  date: string;
  // 다음에 누르는 날짜가 이쪽으로 들어가면 칠한다
  picking: boolean;
}

function DatePart({ label, date, picking }: DatePartProps) {
  return (
    <span className={`date-range-field-part ${picking ? "is-picking" : ""}`.trim()}>
      <span className="date-range-field-label">{label}</span>
      <span className={`date-range-field-value ${date ? "" : "is-empty"}`.trim()}>
        {date ? formatTripDateLong(date) : "날짜 고르기"}
      </span>
    </span>
  );
}

interface DateRangeFieldProps {
  // 고른 입국일·출국일(YYYY-MM-DD). 고르지 않았으면 빈 문자열
  entryDate: string;
  departureDate: string;
  // 달력이 열려 있으면 칸을 강조하고, 다음에 고를 쪽(입국일·출국일)을 칠한다
  active: boolean;
  // 누르면 달력을 열고 닫는다. 없으면 보여 주기만 한다
  onToggle?: () => void;
}

// 입국일 → 출국일과 기간(n박 m일)을 한 칸에 보여 준다
export default function DateRangeField({ entryDate, departureDate, active, onToggle }: DateRangeFieldProps) {
  const pickingDeparture = entryDate !== "" && departureDate === "";
  const className = `date-range-field ${active ? "is-active" : ""}`.trim();
  const content = (
    <>
      <CalendarDays className="date-range-field-icon" aria-hidden="true" />
      <span className="date-range-field-dates">
        <DatePart label="입국일" date={entryDate} picking={active && !pickingDeparture} />
        <ArrowRight className="date-range-field-arrow" aria-hidden="true" />
        <DatePart label="출국일" date={departureDate} picking={active && pickingDeparture} />
        {entryDate && departureDate ? (
          <span className="date-range-field-chip">{formatTripLength(countTripDays(entryDate, departureDate))}</span>
        ) : null}
      </span>
      {onToggle ? <ChevronDown className="date-range-field-chevron" aria-hidden="true" /> : null}
    </>
  );

  return onToggle ? (
    <button type="button" className={className} aria-expanded={active} onClick={onToggle}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}
