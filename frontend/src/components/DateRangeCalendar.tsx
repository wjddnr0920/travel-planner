import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { addDays, todayDate } from "../lib/tripFormat";

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

// 달력 아래 안내. 입국일만 고른 동안에는 출국일을 고르라고 하고, 고를 수 있는 최대 일수(maxDays)를 알린다
export function rangePickHint(pickingDeparture: boolean, maxDays: number): string {
  return pickingDeparture
    ? `출국일을 눌러요. 최대 ${maxDays - 1}박 ${maxDays}일까지 고를 수 있어요.`
    : "입국일을 누른 다음 출국일을 눌러요.";
}

// "2027-01"에서 delta달 뒤(음수면 앞) 달
function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + delta, 1)).toISOString().slice(0, 7);
}

// 달력 한 장의 칸: 1일 앞의 빈칸(null)과 그달의 날짜(YYYY-MM-DD)
function monthCells(month: string): Array<string | null> {
  const [year, monthNumber] = month.split("-").map(Number);
  const leadingBlanks = new Date(year, monthNumber - 1, 1).getDay();
  const dayCount = new Date(year, monthNumber, 0).getDate();
  return [
    ...Array<null>(leadingBlanks).fill(null),
    ...Array.from({ length: dayCount }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`)
  ];
}

// 일요일은 빨강, 토요일은 파랑
function weekdayClass(weekday: number): string {
  if (weekday === 0) {
    return "is-sunday";
  }
  return weekday === 6 ? "is-saturday" : "";
}

interface DateRangeCalendarProps {
  // 고른 입국일·출국일(YYYY-MM-DD). 입국일만 고른 동안에는 출국일이 빈 문자열이다
  entryDate: string;
  departureDate: string;
  // 한 번에 보여 줄 달 수. 좁은 패널에서는 한 달
  months: 1 | 2;
  // 고를 수 있는 최대 일수. AI 추천 일정은 서버가 정한 일수, 직접 일정은 MAX_TRIP_DAYS
  maxDays: number;
  onChange: (entryDate: string, departureDate: string) => void;
}

// 입국일 → 출국일을 달력 하나에서 기간으로 고른다.
// 출국일까지 골라도 닫지 않고, 그다음에 누르면 입국일부터 새로 고른다
export default function DateRangeCalendar({ entryDate, departureDate, months, maxDays, onChange }: DateRangeCalendarProps) {
  const today = todayDate();
  const [firstMonth, setFirstMonth] = useState(() => (entryDate || today).slice(0, 7));
  const pickingDeparture = entryDate !== "" && departureDate === "";
  // 입국일을 누른 뒤에는 최대 일수를 넘는 날을 고를 수 없다
  const lastPickable = pickingDeparture ? addDays(entryDate, maxDays - 1) : null;
  const canGoBack = firstMonth > today.slice(0, 7);

  function pick(date: string) {
    if (pickingDeparture && date >= entryDate) {
      onChange(entryDate, date);
      return;
    }
    onChange(date, "");
  }

  return (
    <div className={`date-range-calendar ${months === 2 ? "is-two-months" : ""}`.trim()}>
      {Array.from({ length: months }, (_, monthIndex) => {
        const month = shiftMonth(firstMonth, monthIndex);
        const [year, monthNumber] = month.split("-").map(Number);
        return (
          <div key={month}>
            <div className="date-range-month-head">
              {monthIndex === 0 ? (
                <button
                  type="button"
                  className="date-range-nav"
                  aria-label="이전 달"
                  disabled={!canGoBack}
                  onClick={() => setFirstMonth(shiftMonth(firstMonth, -1))}
                >
                  <ChevronLeft aria-hidden="true" />
                </button>
              ) : (
                <span className="date-range-nav-spacer" aria-hidden="true" />
              )}
              <strong className="date-range-month-title">
                {year}년 {monthNumber}월
              </strong>
              {monthIndex === months - 1 ? (
                <button
                  type="button"
                  className="date-range-nav"
                  aria-label="다음 달"
                  onClick={() => setFirstMonth(shiftMonth(firstMonth, 1))}
                >
                  <ChevronRight aria-hidden="true" />
                </button>
              ) : (
                <span className="date-range-nav-spacer" aria-hidden="true" />
              )}
            </div>
            <div className="date-range-weekdays" aria-hidden="true">
              {WEEKDAYS.map((weekday, weekdayIndex) => (
                <span key={weekday} className={`date-range-weekday ${weekdayClass(weekdayIndex)}`.trim()}>
                  {weekday}
                </span>
              ))}
            </div>
            <div className="date-range-days">
              {monthCells(month).map((date, cellIndex) => {
                if (date === null) {
                  return <span key={`blank-${cellIndex}`} aria-hidden="true" />;
                }
                const isEntry = date === entryDate;
                const isDeparture = date === departureDate;
                // 기간 띠: 입국일은 오른쪽 절반, 출국일은 왼쪽 절반, 그 사이는 칸 전체
                const inRange =
                  departureDate !== "" && entryDate !== departureDate && date >= entryDate && date <= departureDate;
                const band = !inRange ? "" : isEntry ? "is-band-start" : isDeparture ? "is-band-end" : "is-between";
                const className = [
                  "date-range-day",
                  band,
                  weekdayClass(cellIndex % 7),
                  date === today ? "is-today" : "",
                  isEntry || isDeparture ? "is-picked" : ""
                ]
                  .filter(Boolean)
                  .join(" ");
                const dayNumber = Number(date.slice(8));
                return (
                  <button
                    key={date}
                    type="button"
                    className={className}
                    disabled={date < today || (lastPickable !== null && date > lastPickable)}
                    aria-label={`${monthNumber}월 ${dayNumber}일`}
                    aria-pressed={isEntry || isDeparture}
                    onClick={() => pick(date)}
                  >
                    <span className="date-range-day-number">{dayNumber}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
