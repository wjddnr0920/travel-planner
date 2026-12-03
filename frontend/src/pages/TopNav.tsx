import { Link } from "react-router-dom";

import { useRecentTripIds } from "../lib/recentTrips";

export default function TopNav() {
  const recentTripIds = useRecentTripIds();

  return (
    <header className="top-nav">
      <Link className="brand" to="/">
        타베노트
      </Link>
      <nav className="top-links" aria-label="주요 메뉴">
        {/* 내 여행은 이 브라우저에서 연 여행이 있을 때만 메인 화면에 보인다 */}
        {recentTripIds.length > 0 ? <Link to="/#my-trips">내 여행</Link> : null}
        <Link className="top-links-how" to="/#how">
          만드는 과정
        </Link>
        <Link className="top-links-cta" to="/trip-info" state={{ stage: "destination" }}>
          새 여행 만들기
        </Link>
      </nav>
    </header>
  );
}
