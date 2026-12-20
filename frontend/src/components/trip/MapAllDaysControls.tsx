import { CalendarDays } from "lucide-react";

import { dayColor } from "../../lib/dayColors";

interface AllDaysButtonProps {
  on: boolean;
  onToggle: () => void;
}

// 지도 위 [전체 일정] 버튼: 누르면 여행 전체 장소를 날마다 다른 색으로 찍고, 다시 누르면 고른 날 보기로 돌아간다.
// 식당 버튼과 같은 모양이다
export function AllDaysButton({ on, onToggle }: AllDaysButtonProps) {
  return (
    <button type="button" className="map-restaurant-scope" aria-pressed={on} onClick={onToggle}>
      <CalendarDays aria-hidden="true" />
      전체 일정
    </button>
  );
}

// 전체 일정 보기의 날 색 범례. 버튼 줄 아래에 둔다
export function DayLegend({ days }: { days: number[] }) {
  return (
    <div className="map-day-legend">
      {days.map((day) => (
        <span key={day}>
          <i style={{ background: dayColor(day) }} aria-hidden="true" />
          {day}일차
        </span>
      ))}
    </div>
  );
}
