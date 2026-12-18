// 여행 날짜·시각으로 정하는 일차별 날짜, 이동만 하는 날, 그날 먹을 수 있는 끼니.
// 저장하기 전의 편집본도 바로 보여 주려고 화면에서 계산한다. 규칙은 서버(backend/models/trip_days.py)와 같다

import type { MealType, TripDates, TripInput, TripPace, TripTimes } from "../types";
import { addDays } from "./tripFormat";

// 입국 뒤 공항을 나서기까지, 출국 전 공항에 닿아야 하는 여유(분)
const ENTRY_EXIT_MINUTES = 60;
const DEPARTURE_ARRIVAL_MINUTES = 120;
// 식사를 시작할 수 있는 시간대(분)
const MEAL_WINDOWS: Record<MealType, [number, number]> = {
  lunch: [11 * 60, 13 * 60],
  dinner: [17 * 60, 19 * 60]
};
const MEALS: MealType[] = ["lunch", "dinner"];

// 날짜·시각을 정하지 않았으면 채워 둘 하루 시작·끝 시각
export const DEFAULT_DAILY_START = "09:00";
export const DEFAULT_DAILY_END = "21:00";

// 여행 기간 편집본. 날짜·시각·페이스는 정하기 전까지 null이다
export interface TripPeriodEdits {
  dates: TripDates | null;
  times: TripTimes | null;
  pace: TripPace | null;
}

export function periodOf(input: TripInput): TripPeriodEdits {
  return {
    dates: input.entry_date === null ? null : { entry_date: input.entry_date, departure_date: input.departure_date },
    times:
      input.entry_time === null
        ? null
        : {
            entry_time: input.entry_time.slice(0, 5),
            departure_time: input.departure_time.slice(0, 5),
            daily_start_time: input.daily_start_time.slice(0, 5),
            daily_end_time: input.daily_end_time.slice(0, 5)
          },
    pace: input.pace
  };
}

export function toTripInput(prefecture: string, { dates, times, pace }: TripPeriodEdits): TripInput {
  return {
    prefecture,
    pace,
    ...(dates ?? { entry_date: null, departure_date: null }),
    ...(times ?? { entry_time: null, departure_time: null, daily_start_time: null, daily_end_time: null })
  };
}

export interface DayInfo {
  day: number;
  // 날짜를 정하지 않았으면 null
  travelDate: string | null;
  moveOnly: boolean;
  // 먹을 수 있는 끼니. 시각을 정하지 않은 직접 일정은 점심·저녁 모두다
  meals: MealType[];
}

function minuteOf(time: string): number {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

// 그날 활동 시간(분) 안에 시작할 수 있는 끼니. 마지막 날은 공항에 닿아야 하는 시각 전에 식사를 끝낼 수 있어야 한다
function mealsBetween(start: number, end: number, lastDay: boolean, mealMinutes: number): MealType[] {
  return MEALS.filter((meal) => {
    const [opens, closes] = MEAL_WINDOWS[meal];
    if (start > closes || (meal === "dinner" && end < opens)) {
      return false;
    }
    return !lastDay || Math.max(start, opens) + mealMinutes <= end;
  });
}

export function dayInfos({ dates, times, pace }: TripPeriodEdits, dayCount: number): DayInfo[] {
  const mealMinutes = pace === "널널" ? 90 : 60;
  return Array.from({ length: dayCount }, (_, index) => {
    const day = index + 1;
    const travelDate = dates ? addDays(dates.entry_date, index) : null;
    if (dates === null || times === null) {
      return { day, travelDate, moveOnly: false, meals: MEALS };
    }
    const start = day === 1 ? minuteOf(times.entry_time) + ENTRY_EXIT_MINUTES : minuteOf(times.daily_start_time);
    const end = day === dayCount ? minuteOf(times.departure_time) - DEPARTURE_ARRIVAL_MINUTES : minuteOf(times.daily_end_time);
    const moveOnly = start >= end;
    return { day, travelDate, moveOnly, meals: moveOnly ? [] : mealsBetween(start, end, day === dayCount, mealMinutes) };
  });
}
