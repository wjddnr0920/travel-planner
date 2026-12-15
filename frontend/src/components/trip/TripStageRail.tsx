import { CalendarClock, MapPin, Route, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";

import { STAGES, STAGE_TEXT, canOpenStage } from "../../lib/tripStages";
import type { RunStage, TripDocument } from "../../types";
import AccountSlot from "../auth/AccountSlot";

const STAGE_ICONS: Record<RunStage, LucideIcon> = {
  places: MapPin,
  routes: Route,
  schedule: CalendarClock
};

interface TripStageRailProps {
  trip: TripDocument;
  // 보고 있는 단계 페이지
  viewStage: RunStage;
  // 저장하지 않은 편집이 있으면 떠날지 묻는다. 떠나도 되면 true
  confirmLeave: () => boolean;
  // 저장하지 않은 편집이 있으면 로그아웃할지 묻는다. 로그아웃해도 되면 true
  confirmSignOut: () => boolean;
  // 초안(처음 저장하기 전의 직접 일정)이면 ② 동선을 누를 때 부른다. 초안을 내 여행에 저장한 뒤 순서 화면으로 간다
  onDraftRoutes?: () => void;
  // ② 동선을 지금은 열 수 없으면(장소가 하나도 없는 직접 일정) 시간표처럼 흐리게 둔다
  routesLocked?: boolean;
}

// 레일: 위에는 단계 메뉴, 맨 아래에는 계정 자리. 열 수 있는 단계(결과가 있는 단계, 문서의 지금 단계, 직접 일정의 동선)만 누를 수 있다.
// 초안의 ② 동선은 주소로 옮기지 않고 초안을 저장하는 버튼이다. 장소가 하나도 없는 직접 일정은 ② 동선을 누를 수 없다
export default function TripStageRail({
  trip,
  viewStage,
  confirmLeave,
  confirmSignOut,
  onDraftRoutes,
  routesLocked
}: TripStageRailProps) {
  return (
    <div className="plan-sidebar-rail">
      <nav className="plan-sidebar-rail-nav" aria-label="여행 단계">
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

            const locked = stage === "routes" && routesLocked;

            return (
              <li key={stage}>
                {!locked && onDraftRoutes && stage === "routes" ? (
                  <button type="button" className="plan-sidebar-rail-item" onClick={onDraftRoutes}>
                    {content}
                  </button>
                ) : !locked && canOpenStage(trip, stage) ? (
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
      <AccountSlot variant="rail" confirmSignOut={confirmSignOut} />
    </div>
  );
}
