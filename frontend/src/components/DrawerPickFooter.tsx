import type { ReactNode } from "react";

interface DrawerPickFooterProps {
  // 예: "고른 식당"
  label: string;
  name: string;
  // 고른 곳 칸 위에 두는 줄(공항 창의 "출국 공항도 같은 공항으로 변경")
  before?: ReactNode;
  // 정하는 버튼. 둘이면 나란히 두고, 자리가 모자라면 이름 아래로 내린다
  children: ReactNode;
}

// 숙소·공항·식당 고르기 창 아래: 고른 곳과 정하는 버튼. 일정 화면 위 안내 띠([시간표 보기])와 같은 칸이다
export default function DrawerPickFooter({ label, name, before, children }: DrawerPickFooterProps) {
  return (
    <footer className="airport-drawer-footer">
      {before}
      <div className="trip-review-bar airport-drawer-pick">
        <div className="trip-review-text">
          <p className="airport-drawer-pick-label">{label}</p>
          <p className="airport-drawer-pick-name">{name}</p>
        </div>
        <div className="airport-drawer-pick-buttons">{children}</div>
      </div>
    </footer>
  );
}
