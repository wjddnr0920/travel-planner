import { Link } from "react-router-dom";

import AiCreditChip from "../components/AiCreditChip";
import BrandLogo from "../components/BrandLogo";
import AccountSlot from "../components/auth/AccountSlot";
import { useAuth } from "../lib/auth";
import { NATION_AREA } from "../lib/restaurantAreas";

export default function TopNav() {
  const auth = useAuth();

  return (
    <header className="top-nav">
      <Link className="brand" to="/">
        <BrandLogo />
      </Link>
      <nav className="top-links" aria-label="주요 메뉴">
        {/* 내 여행은 계정의 여행이라 로그인했을 때만 보인다 */}
        {auth.status === "signedIn" ? <Link to="/my-trips">내 여행</Link> : null}
        {/* 좁은 화면에서는 메뉴가 한 줄에 들어가도록 "식당"으로 줄여 보여 준다 */}
        <Link to={`/restaurants/${NATION_AREA.slug}`} aria-label="식당 둘러보기">
          <span className="top-links-full">식당 둘러보기</span>
          <span className="top-links-short">식당</span>
        </Link>
        <Link className="top-links-how" to="/#how">
          만드는 과정
        </Link>
        <Link className="top-links-cta" to="/trip-info" state={{ stage: "destination" }}>
          새 여행 만들기
        </Link>
        <AiCreditChip />
        {/* 계정 자리는 맨 오른쪽: 로그인 전에는 로그인, 로그인 뒤에는 프로필이라 새 여행 만들기 자리가 바뀌지 않는다 */}
        <AccountSlot variant="nav" />
      </nav>
    </header>
  );
}
