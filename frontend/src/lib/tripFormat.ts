// 여행 날짜·시각 표시. 시각은 브라우저 시간대로 바꾸지 않고 일본 현지 시각 그대로 보여 준다

const WEEKDAY_NAMES = ["일", "월", "화", "수", "목", "금", "토"];

// "2027-01-15" → "1/15(금)"
export function formatTripDate(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const weekday = WEEKDAY_NAMES[new Date(year, month - 1, day).getDay()];
  return `${month}/${day}(${weekday})`;
}

// "2027-01-15T11:00:00" 또는 "2027-01-15T11:00:00+09:00" → "11:00"
export function formatClock(dateTime: string): string {
  return dateTime.slice(11, 16);
}

// 일수 → "2박 3일". 하루면 "당일치기"
export function formatTripLength(dayCount: number): string {
  return dayCount === 1 ? "당일치기" : `${dayCount - 1}박 ${dayCount}일`;
}

// "10:00:00" 또는 "10:00" → "10:00"
export function formatTime(time: string): string {
  return time.slice(0, 5);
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
