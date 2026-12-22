import { CalendarClock, CircleQuestionMark, Route, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";

import { PAGE_TEXT, TRIP_PAGES, canOpenPage } from "../../lib/tripStages";
import type { TripDocument, TripPage } from "../../types";
import AccountSlot from "../auth/AccountSlot";

const PAGE_ICONS: Record<TripPage, LucideIcon> = {
  plan: Route,
  schedule: CalendarClock
};

interface TripStageRailProps {
  trip: TripDocument;
  // 보고 있는 단계 페이지
  viewPage: TripPage;
  // 저장하지 않은 편집이 있으면 떠날지 묻는다. 떠나도 되면 true
  confirmLeave: () => boolean;
  // 저장하지 않은 편집이 있으면 로그아웃할지 묻는다. 로그아웃해도 되면 true
  confirmSignOut: () => boolean;
  // 화면의 안내를 연다. 안내가 없는 화면이면 없다
  onHelp?: () => void;
}

// 레일: 위에는 단계 메뉴(일정·시간표), 맨 아래에는 [도움말]과 계정 자리. 시간표는 만든 뒤에만 누를 수 있다
export default function TripStageRail({ trip, viewPage, confirmLeave, confirmSignOut, onHelp }: TripStageRailProps) {
  return (
    <div className="plan-sidebar-rail">
      <nav className="plan-sidebar-rail-nav" aria-label="여행 단계">
        <ul className="plan-sidebar-rail-menu">
          {TRIP_PAGES.map((page) => {
            const Icon = PAGE_ICONS[page];
            const content = (
              <>
                <span className="plan-sidebar-rail-icon" aria-hidden="true">
                  <Icon />
                </span>
                <span className="plan-sidebar-rail-label">{PAGE_TEXT[page].tab}</span>
              </>
            );
            return (
              <li key={page}>
                {canOpenPage(trip, page) ? (
                  <Link
                    to={`/trips/${trip.id}/${page}`}
                    className={`plan-sidebar-rail-item ${page === viewPage ? "is-active" : ""}`.trim()}
                    aria-current={page === viewPage ? "page" : undefined}
                    onClick={(event) => {
                      if (page !== viewPage && !confirmLeave()) {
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
      {onHelp ? (
        <button type="button" className="rail-help" onClick={onHelp}>
          <CircleQuestionMark aria-hidden="true" />
          도움말
        </button>
      ) : null}
      <AccountSlot variant="rail" confirmSignOut={confirmSignOut} />
    </div>
  );
}
