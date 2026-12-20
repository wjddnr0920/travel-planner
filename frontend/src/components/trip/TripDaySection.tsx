import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { ExternalLink } from "lucide-react";

import { googleMapsListUrl } from "../../lib/googleMapsList";
import { formatTripDate } from "../../lib/tripFormat";

// 그날로 내릴 때, 위에 붙는 저장 막대(없으면 사이드바 위 끝)와 일차 머리 사이(px)
const DAY_SCROLL_GAP = 12;

interface TripDaySectionProps {
  day: number;
  // 날짜를 정하지 않은 직접 일정은 null
  travelDate: string | null;
  // 일차 옆에 붙이는 표시(예: 다시 만들 날)
  badge?: string;
  // 일차 오른쪽 버튼(예: 일차 순서 바꾸기)
  actions?: ReactNode;
  // 그날 장소의 Google 장소 ID(순서대로). 있으면 버튼 앞에 그날 장소를 Google 지도 목록으로 여는 링크를 둔다
  mapsPlaceIds: string[];
  // 일차 아래에 덧붙이는 한 줄(예: 그날 방문하는 도시)
  detail?: string;
  // 활동 시간이 없어 공항↔숙소 이동만 하는 날
  moveOnly: boolean;
  // 그날 카드에 장소 사진을 보여 주면 카드 맨 아래에 사진 출처를 붙인다
  photoCredit?: boolean;
  // 전체 일정 보기에서 일차 이름 앞에 두는 날 색 점(지도 범례와 같은 색). 장소가 없는 날이나 하루 보기에서는 없다
  dotColor?: string;
  selected: boolean;
  onSelect: (day: number) => void;
  // 참이 되면 사이드바를 그날로 다시 내린다(다시 최적화를 마친 날). 그사이 다른 곳으로 내려 보고 있으면 그대로 둔다
  returnHere?: boolean;
  children: ReactNode;
}

// 일차 카드. 일차를 누르면 그날을 고르고 지도를 그날 장소에 맞춘다.
// 단계 페이지를 열 때 고른 날이 2일차 이후면 그날 머리가 사이드바 맨 위에 오게 내린다(지도와 같은 날을 보이게)
export default function TripDaySection({
  day,
  travelDate,
  badge,
  actions,
  mapsPlaceIds,
  detail,
  moveOnly,
  photoCredit = false,
  dotColor,
  selected,
  onSelect,
  returnHere = false,
  children
}: TripDaySectionProps) {
  const sectionRef = useRef<HTMLElement>(null);

  // 그날 머리가 사이드바 맨 위에 오게 바로 내린다
  function scrollToDay(sidebar: HTMLElement) {
    const sidebarTop = sidebar.getBoundingClientRect().top;
    sidebar.scrollTop += sectionRef.current!.getBoundingClientRect().top - sidebarTop;
    // 저장 막대(일정 화면)는 내린 뒤에야 위에 붙으므로, 붙은 자리를 재어 가린 만큼 다시 올린다
    const sticky = sidebar.querySelector<HTMLElement>(".trip-edit-sticky");
    const covered = sticky ? sticky.getBoundingClientRect().bottom - sidebarTop : 0;
    sidebar.scrollTop -= covered + DAY_SCROLL_GAP;
  }

  // 페이지를 열 때 한 번만 맞춘다. 일차 머리를 눌러 고를 때는 이미 보이는 곳이라 움직이지 않는다
  useLayoutEffect(() => {
    if (selected && day !== 1) {
      scrollToDay(sectionRef.current!.closest<HTMLElement>(".plan-sidebar")!);
    }
  }, []);

  // 내릴 자리를 재고 맨 위로 되돌린 뒤 부드럽게 내린다
  useEffect(() => {
    const sidebar = sectionRef.current!.closest<HTMLElement>(".plan-sidebar")!;
    if (!returnHere || sidebar.scrollTop > 0) {
      return;
    }
    scrollToDay(sidebar);
    const top = sidebar.scrollTop;
    sidebar.scrollTop = 0;
    sidebar.scrollTo({ top, behavior: "smooth" });
  }, [returnHere]);

  return (
    <article ref={sectionRef} className={`itinerary-section ${selected ? "active" : ""}`.trim()}>
      <div className="itinerary-header">
        <button type="button" className="day-select-button" aria-pressed={selected} onClick={() => onSelect(day)}>
          {dotColor ? <span className="trip-day-dot" style={{ background: dotColor }} aria-hidden="true" /> : null}
          <strong>{day}일차</strong>
          {travelDate ? <span className="trip-day-date">{formatTripDate(travelDate)}</span> : null}
          {badge ? <span className="trip-badge">{badge}</span> : null}
        </button>
        {mapsPlaceIds.length > 0 || actions ? (
          <div className="day-header-actions">
            {mapsPlaceIds.length > 0 ? (
              <a
                className="trip-day-maps-link"
                href={googleMapsListUrl(mapsPlaceIds)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${day}일차 장소를 Google 지도에 저장(새 탭)`}
              >
                구글맵에 저장
                <ExternalLink aria-hidden="true" strokeWidth={2.4} />
              </a>
            ) : null}
            {actions}
          </div>
        ) : null}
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
