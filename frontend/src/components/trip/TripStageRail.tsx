import { CalendarClock, MapPin, Route, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";

import { STAGES, STAGE_TEXT } from "../../lib/tripStages";
import type { RunStage, TripDocument } from "../../types";

const STAGE_ICONS: Record<RunStage, LucideIcon> = {
  places: MapPin,
  routes: Route,
  schedule: CalendarClock
};

interface TripStageRailProps {
  trip: TripDocument;
  // 문서의 지금 단계 페이지와 보고 있는 단계 페이지
  currentPage: RunStage;
  viewStage: RunStage;
  // 저장하지 않은 편집이 있으면 떠날지 묻는다. 떠나도 되면 true
  confirmLeave: () => boolean;
}

// 레일의 단계 메뉴. 결과가 있는 단계와 문서의 지금 단계만 누를 수 있다
export default function TripStageRail({ trip, currentPage, viewStage, confirmLeave }: TripStageRailProps) {
  return (
    <nav className="plan-sidebar-rail" aria-label="여행 단계">
      <ul className="plan-sidebar-rail-menu">
        {STAGES.map((stage) => {
          const Icon = STAGE_ICONS[stage];
          const content = (
            <>
              <span className="plan-sidebar-rail-icon" aria-hidden="true">
                <Icon />
              </span>
              <span className="plan-sidebar-rail-label">{STAGE_TEXT[stage].tab}</span>
            </>
          );

          return (
            <li key={stage}>
              {stage === currentPage || trip[stage] !== null ? (
                <Link
                  to={`/trips/${trip.id}/${stage}`}
                  className={`plan-sidebar-rail-item ${stage === viewStage ? "is-active" : ""}`.trim()}
                  aria-current={stage === viewStage ? "page" : undefined}
                  onClick={(event) => {
                    if (stage !== viewStage && !confirmLeave()) {
                      event.preventDefault();
                    }
                  }}
                >
                  {content}
                </Link>
              ) : (
                <span className="plan-sidebar-rail-item is-disabled" aria-disabled="true">
                  {content}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
