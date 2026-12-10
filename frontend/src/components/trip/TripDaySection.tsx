import type { ReactNode } from "react";

import { formatTripDate } from "../../lib/tripFormat";

interface TripDaySectionProps {
  day: number;
  // 날짜를 정하지 않은 직접 일정은 null
  travelDate: string | null;
  // 일차 옆에 붙이는 표시(예: 다시 만들 날)
  badge?: string;
  // 일차 오른쪽 버튼(예: 일차 순서 바꾸기)
  actions?: ReactNode;
  // 일차 아래에 덧붙이는 한 줄(예: 그날 방문하는 도시)
  detail?: string;
  // 활동 시간이 없어 공항↔숙소 이동만 하는 날
  moveOnly: boolean;
  // 그날 카드에 장소 사진을 보여 주면 카드 맨 아래에 사진 출처를 붙인다
  photoCredit?: boolean;
  selected: boolean;
  onSelect: (day: number) => void;
  children: ReactNode;
}

// 일차 카드. 일차를 누르면 그날을 고르고 지도를 그날 장소에 맞춘다
export default function TripDaySection({
  day,
  travelDate,
  badge,
  actions,
  detail,
  moveOnly,
  photoCredit = false,
  selected,
  onSelect,
  children
}: TripDaySectionProps) {
  return (
    <article className={`itinerary-section ${selected ? "active" : ""}`.trim()}>
      <div className="itinerary-header">
        <button type="button" className="day-select-button" aria-pressed={selected} onClick={() => onSelect(day)}>
          <strong>{day}일차</strong>
          {travelDate ? <span className="trip-day-date">{formatTripDate(travelDate)}</span> : null}
          {badge ? <span className="trip-badge">{badge}</span> : null}
        </button>
        {actions ? <div className="day-header-actions">{actions}</div> : null}
      </div>
      {detail ? <p className="itinerary-reason">{detail}</p> : null}
      {moveOnly ? (
        <p className="trip-day-notice">
          이동만 하는 날이에요. 관광과 식사 없이 {day === 1 ? "공항에서 숙소로" : "숙소에서 공항으로"} 이동만 해요.
        </p>
      ) : null}
      {children}
      {photoCredit ? <p className="photo-credit">사진: Google Maps</p> : null}
    </article>
  );
}
