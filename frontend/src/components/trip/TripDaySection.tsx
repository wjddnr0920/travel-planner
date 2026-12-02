import type { ReactNode } from "react";

import { formatTripDate } from "../../lib/tripFormat";

interface TripDaySectionProps {
  day: number;
  travelDate: string;
  // 일차 아래에 덧붙이는 한 줄(예: 그날 방문하는 도시)
  detail?: string;
  // 활동 시간이 없어 공항↔숙소 이동만 하는 날
  moveOnly: boolean;
  selected: boolean;
  onSelect: (day: number) => void;
  children: ReactNode;
}

// 일차 카드. 일차를 누르면 그날을 고르고 지도를 그날 장소에 맞춘다
export default function TripDaySection({
  day,
  travelDate,
  detail,
  moveOnly,
  selected,
  onSelect,
  children
}: TripDaySectionProps) {
  return (
    <article className={`itinerary-section ${selected ? "active" : ""}`.trim()}>
      <div className="itinerary-header">
        <button type="button" className="day-select-button" aria-pressed={selected} onClick={() => onSelect(day)}>
          <strong>{day}일차</strong>
          <span className="trip-day-date">{formatTripDate(travelDate)}</span>
        </button>
      </div>
      {detail ? <p className="itinerary-reason">{detail}</p> : null}
      {moveOnly ? (
        <p className="trip-day-notice">
          이동만 하는 날이에요. 관광과 식사 없이 {day === 1 ? "공항에서 숙소로" : "숙소에서 공항으로"} 이동만 해요.
        </p>
      ) : null}
      {children}
    </article>
  );
}
