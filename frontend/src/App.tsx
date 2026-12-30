import { useState } from "react";
import {
  Navigate,
  Route,
  RouterProvider,
  Routes,
  createBrowserRouter,
  matchPath,
  useLocation,
  useNavigate
} from "react-router-dom";

import { keptBeforeSignIn } from "./lib/auth";
import { TRIP_INFO_KEPT } from "./lib/googleSignIn";
import { NATION_AREA } from "./lib/restaurantAreas";
import MainPage from "./pages/MainPage";
import MyTripsPage from "./pages/MyTripsPage";
import RestaurantRegionPage from "./pages/restaurants/RestaurantRegionPage";
import TopNav from "./pages/TopNav";
import TripInfoPage from "./pages/TripInfoPage";
import TripPlannerPage from "./pages/trip/TripPlannerPage";

// 식당 둘러보기 지역 화면의 주소. 지역은 전국(all), 지방(kansai), 도도부현(osaka)이고, 식당 정보는 지역 화면의 목록 자리에 연다
const RESTAURANT_REGION_PATH = "/restaurants/:area/:restaurantId?";

function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  // 여행 단계 페이지는 지도를 화면 전체에 까는 레이아웃이라 위쪽 메뉴를 숨긴다
  const usesPlannerLayout = location.pathname.startsWith("/trips/");
  // 식당 지역 화면은 넓은 화면에서만 지도를 화면 끝까지 채우고 위쪽 메뉴를 숨긴다. 화면 폭은 CSS가 가린다(page--region)
  const usesRegionLayout = matchPath(RESTAURANT_REGION_PATH, location.pathname) !== null;
  // 고른 여행지(도도부현). 여행 정보 입력 화면을 떠났다 와도 남기고, 구글에 로그인하러 다녀와도 되살린다
  const [destination, setDestination] = useState(
    () => keptBeforeSignIn<{ destination: string }>(TRIP_INFO_KEPT)?.destination ?? ""
  );

  // 메인에서 고른 도도부현으로 새 여행을 시작한다. 여행지 선택 화면이 그곳을 고른 채로 열린다
  function selectDestination(prefecture: string) {
    setDestination(prefecture);
    navigate("/trip-info", { state: { stage: "destination" } });
  }

  return (
    <div className={`page ${usesPlannerLayout ? "page--plan" : ""} ${usesRegionLayout ? "page--region" : ""}`}>
      {!usesPlannerLayout ? <TopNav /> : null}
      <Routes>
        <Route path="/" element={<MainPage onSelectDestination={selectDestination} />} />
        <Route
          path="/trip-info"
          element={<TripInfoPage destination={destination} onChangeDestination={setDestination} />}
        />
        {/* 내 여행: 로그인한 계정의 여행(쪽 번호는 ?page=) */}
        <Route path="/my-trips" element={<MyTripsPage />} />
        {/* 식당 둘러보기. 지역이 없는 주소는 전국 지도로 옮긴다 */}
        <Route path="/restaurants" element={<Navigate to={`/restaurants/${NATION_AREA.slug}`} replace />} />
        <Route path={RESTAURANT_REGION_PATH} element={<RestaurantRegionPage />} />
        {/* 여행의 단계별 페이지(일정·시간표). 단계가 없는 주소는 지금 단계로 옮기고, 새로고침해도 복원한다 */}
        <Route path="/trips/:tripId/:stage?" element={<TripPlannerPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}

// 저장하지 않은 편집이 있을 때 브라우저 뒤로 가기를 막으려면(useBlocker) 데이터 라우터가 필요하다.
// 화면 경로는 지금처럼 AppShell 안의 Routes가 정한다
const router = createBrowserRouter([{ path: "*", element: <AppShell /> }]);

function App() {
  return <RouterProvider router={router} />;
}

export default App;
