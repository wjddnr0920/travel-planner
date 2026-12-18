// 여행 날짜·시각 표시. 시각은 브라우저 시간대로 바꾸지 않고 일본 현지 시각 그대로 보여 준다

const WEEKDAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];

// 식사 종류의 화면 이름
export const MEAL_LABELS = { lunch: "점심", dinner: "저녁" } as const;

// "2027-01-15" → "1/15(금)"
export function formatTripDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const weekday = WEEKDAY_NAMES[new Date(year, month - 1, day).getDay()];
  return `${month}/${day}(${weekday})`;
}

// "2027-01-15" → "1월 15일 (금)"
export function formatTripDateLong(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const weekday = WEEKDAY_NAMES[new Date(year, month - 1, day).getDay()];
  return `${month}월 ${day}일 (${weekday})`;
}

// "2027-01-15" → "1/15"
export function formatMonthDay(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  return `${month}/${day}`;
}

// 브라우저 시간대 기준 오늘 날짜(YYYY-MM-DD)
export function todayDate(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

// "2027-01-15T11:00:00" 또는 "2027-01-15T11:00:00+09:00" → "11:00"
export function formatClock(dateTime: string): string {
  return dateTime.slice(11, 16);
}

// 두 일시 사이의 분(to가 늦으면 양수). 시간대가 붙어 있어도 떼고 일본 현지 시각끼리 뺀다
export function minutesBetween(from: string, to: string): number {
  const toTime = (dateTime: string) => Date.parse(`${dateTime.slice(0, 16)}:00Z`);
  return (toTime(to) - toTime(from)) / 60_000;
}

// 일수 → "2박 3일". 하루면 "당일치기"
export function formatTripLength(dayCount: number): string {
  return dayCount === 1 ? "당일치기" : `${dayCount - 1}박 ${dayCount}일`;
}

// 거리(m) → "850m", 1,000m부터는 "1.4km"
export function formatDistance(meters: number): string {
  return meters < 1000 ? `${Math.round(meters)}m` : `${(meters / 1000).toFixed(1)}km`;
}

// 요금(엔) → "¥1,670"
export function formatFare(yen: number): string {
  return `¥${yen.toLocaleString("ko-KR")}`;
}

// 그날 0시 기준 분 단위 영업 구간 → "11:00~15:00, 17:00~다음 날 01:00". 그날 영업 구간이 없으면 "이날 영업 안 함", 모르면 "영업시간 미확인"
export function formatOpeningIntervals(intervals: Array<[number, number]> | null): string {
  if (intervals === null) {
    return "영업시간 미확인";
  }
  if (intervals.length === 0) {
    return "이날 영업 안 함";
  }
  const clock = (minutes: number) => {
    const sameDay = minutes % 1440;
    const text = `${String(Math.floor(sameDay / 60)).padStart(2, "0")}:${String(sameDay % 60).padStart(2, "0")}`;
    return minutes >= 1440 ? `다음 날 ${text}` : text;
  };
  return intervals.map(([start, end]) => `${clock(start)}~${clock(end)}`).join(", ");
}

// [2, 3] → "2·3일차"
export function formatDays(days: number[]): string {
  return `${days.join("·")}일차`;
}

// "2027-01-17"에서 days일 뒤(음수면 앞) 날짜
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

// 입국일부터 출국일까지의 일수(양 끝 포함)
export function countTripDays(entryDate: string, departureDate: string): number {
  const toUtcTime = (date: string) => {
    const [year, month, day] = date.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((toUtcTime(departureDate) - toUtcTime(entryDate)) / 86_400_000) + 1;
}

// 분 → "50분", "1시간", "1시간 30분"
export function formatMinutes(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours > 0 ? `${hours}시간` : "", rest > 0 ? `${rest}분` : ""].filter(Boolean).join(" ");
}
