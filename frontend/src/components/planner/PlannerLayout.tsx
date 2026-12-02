import type { ReactNode } from "react";

interface PlannerLayoutProps {
  // 왼쪽 레일 메뉴(nav)
  rail: ReactNode;
  // 레일 옆 사이드바 내용
  sidebar: ReactNode;
  // 사이드바 위에 여는 drawer(숙소·공항 선택 등). 레일·사이드바 영역을 덮는다
  drawers?: ReactNode;
  // 화면 전체에 까는 지도
  map: ReactNode;
}

// 지도를 화면 전체에 깔고 왼쪽에 레일·사이드바를 띄우는 레이아웃(/plan과 같은 구조).
// App이 이 레이아웃을 쓰는 주소에 page--plan을 붙여 전체 화면으로 만든다. 사이드바 폭은 화면 폭에 따라 바뀐다(planner-layout)
export default function PlannerLayout({ rail, sidebar, drawers, map }: PlannerLayoutProps) {
  return (
    <main className="page-stack plan-page planner-layout">
      <div className="plan-layout">
        <div className="plan-sidebar-overlay">
          {rail}
          <aside className="plan-sidebar">{sidebar}</aside>
          {drawers}
        </div>
        <section className="map-stage map-stage-full">{map}</section>
      </div>
    </main>
  );
}
