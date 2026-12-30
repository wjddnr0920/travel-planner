import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";

import { listBrowseRestaurants } from "../../api";
import AiCreditChip from "../../components/AiCreditChip";
import BrandLogo from "../../components/BrandLogo";
import ReloadButton from "../../components/ReloadButton";
import AccountSlot from "../../components/auth/AccountSlot";
import AreaPicker from "../../components/restaurants/AreaPicker";
import CategoryChips from "../../components/restaurants/CategoryChips";
import RestaurantDetailPanel from "../../components/restaurants/RestaurantDetailPanel";
import RestaurantList from "../../components/restaurants/RestaurantList";
import RestaurantMap from "../../components/restaurants/RestaurantMap";
import RestaurantScopeTabs from "../../components/restaurants/RestaurantScopeTabs";
import { isInMapArea } from "../../lib/mapRestaurants";
import { usePageTitle } from "../../lib/pageTitle";
import { AREA_BY_SLUG, NATION_AREA, isInArea, placeLabel, type RestaurantArea } from "../../lib/restaurantAreas";
import {
  RESTAURANT_SCOPES,
  countCategories,
  matchesName,
  sortRestaurants,
  type RestaurantSort
} from "../../lib/restaurantBrowse";
import type { RegionRestaurant } from "../../types";

// 좁은 화면에서 식당 정보를 열 때 지도 위에 남기는 여백(px)
const DETAIL_SCROLL_MARGIN = 16;

type RestaurantsLoad =
  | { status: "loading" }
  | { status: "loaded"; data: RegionRestaurant[] }
  | { status: "failed"; message: string };

interface AreaViewProps {
  area: RestaurantArea;
  restaurantId: string | null;
}

// 넓은 화면(1081px 이상)은 왼쪽 패널과 화면 끝까지 채운 지도다: 패널 머리(지역 바)는 고정하고 본문(목록·식당 정보)만 스크롤한다.
// 좁은 화면은 패널 상자 없이 지역 바 · 지도 · 목록 순으로 쌓고 문서를 스크롤한다. 배치는 CSS가 화면 폭으로 가린다.
// 전국 식당을 한 번 받아 두고 고른 지역의 식당만 보여 준다. 지역을 바꿔도 목록과 지도를 새로 불러오지 않는다
function AreaView({ area, restaurantId }: AreaViewProps) {
  const navigate = useNavigate();
  const [load, setLoad] = useState<RestaurantsLoad>({ status: "loading" });
  // 다시 시도할 때 늘려서 다시 불러온다
  const [attempt, setAttempt] = useState(0);
  const [scope, setScope] = useState(RESTAURANT_SCOPES[0]);
  // 고른 종류들. 비어 있으면 전체
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [sort, setSort] = useState<RestaurantSort>("posts");
  const [query, setQuery] = useState("");
  // [지도에 보이는 식당만 보기]를 누른 때의 지도 범위. 누르지 않았으면 null이고 고른 지역 전체를 보여 준다
  const [mapArea, setMapArea] = useState<google.maps.LatLngBoundsLiteral | null>(null);
  // 지역에 맞춘 자리나 위의 버튼을 누른 자리에서 지도가 움직였는지. 움직였으면 그 버튼을 띄운다
  const [moved, setMoved] = useState(false);
  // 같은 지역을 다시 고르면 늘려 지도를 그 지역에 다시 맞춘다
  const [fitRound, setFitRound] = useState(0);
  // 목록에서 마우스를 올린 식당. 지도에 그 식당 이름을 띄운다
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const panelBodyRef = useRef<HTMLDivElement>(null);
  const mapPanelRef = useRef<HTMLElement>(null);
  // 식당 정보를 열기 전 목록을 보던 스크롤 위치. 넓은 화면은 패널 본문이, 좁은 화면은 문서가 스크롤된다
  const listScrollRef = useRef({ panel: 0, page: 0 });
  const listPath = `/restaurants/${area.slug}`;
  usePageTitle(`${area.label} 식당`);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ status: "loading" });
    listBrowseRestaurants(controller.signal)
      .then(({ restaurants }) => setLoad({ status: "loaded", data: restaurants }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoad({ status: "failed", message: error instanceof Error ? error.message : "식당 목록을 불러오지 못했어요." });
      });
    return () => controller.abort();
  }, [attempt]);

  const nationRestaurants = useMemo(() => (load.status === "loaded" ? load.data : []), [load]);
  const restaurants = useMemo(
    () => nationRestaurants.filter((restaurant) => isInArea(area, restaurant.prefecture)),
    [nationRestaurants, area]
  );

  // 식당 목록을 받거나 지역을 바꾸면 탭·칩·검색과 지도 범위를 처음으로 돌린다.
  // 식당 정보 주소로 들어오면 그 식당의 큰 범위를, 아니면 식당이 있는 첫 범위를 연다
  const [startedWith, setStartedWith] = useState(restaurants);
  if (startedWith !== restaurants) {
    const opened = restaurants.find((restaurant) => restaurant.restaurant_id === restaurantId);
    const firstScope = RESTAURANT_SCOPES.find((item) => restaurants.some((restaurant) => restaurant.scope === item));
    setStartedWith(restaurants);
    setScope(opened?.scope ?? firstScope ?? RESTAURANT_SCOPES[0]);
    setSelectedCategories([]);
    setQuery("");
    setMapArea(null);
    setMoved(false);
  }

  // 지역이 바뀌면 앞 지역의 목록을 보던 위치는 잊는다
  useLayoutEffect(() => {
    listScrollRef.current = { panel: 0, page: 0 };
  }, [area]);

  // 지역·탭·칩·검색·정렬이나 지도 범위를 바꾸면 새 목록을 처음부터 보여 준다(넓은 화면에서는 목록을 내린 채로도 바꿀 수 있다)
  useLayoutEffect(() => {
    panelBodyRef.current!.scrollTop = 0;
  }, [area, scope, selectedCategories, query, sort, mapArea]);

  // 식당 정보를 열면 정보 맨 위가 보이게 올리고, 목록으로 돌아오면 목록을 보던 위치로 되돌린다
  useLayoutEffect(() => {
    const panelBody = panelBodyRef.current!;
    if (restaurantId === null) {
      panelBody.scrollTop = listScrollRef.current.panel;
      window.scrollTo({ top: listScrollRef.current.page });
      return;
    }
    panelBody.scrollTop = 0;
    // 좁은 화면에서는 지도부터 보이게 문서를 올린다. 목록을 불러오는 중에 식당 정보 주소로 들어오면 아직 지도가 없다
    const mapPanel = mapPanelRef.current;
    if (!mapPanel) {
      return;
    }
    const top = mapPanel.getBoundingClientRect().top + window.scrollY - DETAIL_SCROLL_MARGIN;
    if (window.scrollY > top) {
      window.scrollTo({ top });
    }
  }, [restaurantId]);

  // 탭과 칩의 곳 수는 목록과 같이 센다: 지도 범위로 좁혀 보는 동안은 그 안에서만 센다
  const counted = useMemo(
    () => (mapArea ? restaurants.filter((restaurant) => isInMapArea(mapArea, restaurant)) : restaurants),
    [restaurants, mapArea]
  );
  const inScope = useMemo(() => counted.filter((restaurant) => restaurant.scope === scope), [counted, scope]);
  // 고른 종류가 지도 범위 안에 없어도 칩은 남긴다. 칩이 사라지면 끌 수 없다
  const categories = useMemo(() => {
    const found = countCategories(inScope);
    const missing = selectedCategories.filter((category) => !found.some((item) => item.category === category));
    return [...found, ...missing.map((category) => ({ category, count: 0 }))];
  }, [inScope, selectedCategories]);
  // 이름으로 찾는 동안은 탭·종류와 상관없이 지역 전체에서 찾는다. 이름만 아는 가게는 어느 탭에 있는지 모른다
  const searching = query.trim() !== "";
  // 지도에 찍는 식당. 지도에도 넘기니 지역·탭·칩·검색이 바뀔 때만 새로 만든다.
  // 목록을 지도 범위로 좁혀도 지도에는 그대로 두어, 옆 동네로 옮겨 가며 볼 수 있게 한다
  const onMap = useMemo(
    () =>
      restaurants.filter((restaurant) =>
        searching
          ? matchesName(restaurant, query)
          : restaurant.scope === scope &&
            (selectedCategories.length === 0 || selectedCategories.includes(restaurant.category))
      ),
    [restaurants, searching, query, scope, selectedCategories]
  );
  const visible = useMemo(
    () =>
      sortRestaurants(mapArea ? onMap.filter((restaurant) => isInMapArea(mapArea, restaurant)) : onMap, sort),
    [onMap, mapArea, sort]
  );

  function rememberListScroll() {
    if (restaurantId === null) {
      listScrollRef.current = { panel: panelBodyRef.current!.scrollTop, page: window.scrollY };
    }
  }

  function openRestaurant(id: string) {
    rememberListScroll();
    navigate(`${listPath}/${id}`);
  }

  // 탭·칩·검색을 바꾸면 목록으로 돌아간다(고른 식당이 목록에서 빠질 수 있다)
  function closeDetail() {
    if (restaurantId !== null) {
      navigate(listPath);
    }
  }

  function changeScope(next: string) {
    setScope(next);
    setSelectedCategories([]);
    closeDetail();
  }

  function changeCategories(next: string[]) {
    setSelectedCategories(next);
    closeDetail();
  }

  // 이름은 고른 지역 전체에서 찾는다. 지도 범위로 좁혀 보던 중이면 푼다
  function changeQuery(next: string) {
    setQuery(next);
    if (mapArea) {
      showWholeArea();
    }
    closeDetail();
  }

  function showMapArea(next: google.maps.LatLngBoundsLiteral) {
    setMapArea(next);
    setMoved(false);
  }

  // 지도 범위로 좁힌 것을 푼다. 지도는 그 자리에 있으니 다시 좁힐 수 있게 버튼을 띄운다
  function showWholeArea() {
    setMapArea(null);
    setMoved(true);
  }

  function pickArea(slug: string) {
    if (slug !== area.slug) {
      navigate(`/restaurants/${slug}`);
      return;
    }
    // 보고 있는 지역을 다시 고르면 그 지역 전체로 돌아간다
    setMapArea(null);
    setMoved(false);
    setFitRound((round) => round + 1);
    closeDetail();
  }

  // 다른 지역 식당의 주소로 들어오면 그 식당의 도도부현 화면으로 옮긴다
  const elsewhere = nationRestaurants.find(
    (restaurant) => restaurant.restaurant_id === restaurantId && !isInArea(area, restaurant.prefecture)
  );
  const loaded = load.status === "loaded";
  const pageClassName = ["restaurants-region", restaurantId !== null ? "is-detail" : null, searching ? "is-searching" : null]
    .filter(Boolean)
    .join(" ");

  return (
    <main className={pageClassName}>
      <div className="restaurants-panel">
        <div className="restaurants-panel-head">
          {/* 넓은 화면에는 위쪽 메뉴가 없어 패널 머리에 서비스 로고, 새 여행 만들기, 계정 자리를 둔다 */}
          <div className="restaurants-panel-brand">
            <Link className="plan-sidebar-brand" to="/">
              <BrandLogo />
            </Link>
            <span className="restaurants-panel-actions">
              <Link className="trip-secondary-button" to="/trip-info" state={{ stage: "destination" }}>
                새 여행 만들기
              </Link>
              <AiCreditChip />
              <AccountSlot variant="panel" />
            </span>
          </div>

          {/* 지역 바: 넓은 화면에서 식당 정보를 여는 동안은 숨겨 정보가 패널 전체를 쓴다 */}
          {loaded ? (
            <section className="restaurants-region-bar" aria-label="지역과 음식 종류">
              <div className="restaurants-region-top">
                <AreaPicker restaurants={nationRestaurants} area={area} onPick={pickArea} />
                {mapArea ? (
                  <button type="button" className="restaurants-map-only" onClick={showWholeArea}>
                    지도에 보이는 곳만
                    <X aria-label="풀기" />
                  </button>
                ) : null}
                <div className="restaurants-name-search">
                  <Search aria-hidden="true" />
                  <input
                    type="search"
                    aria-label={`${area.label} 식당 이름으로 찾기`}
                    placeholder="식당 이름으로 찾기"
                    value={query}
                    onChange={(event) => changeQuery(event.target.value)}
                  />
                </div>
              </div>
              <RestaurantScopeTabs restaurants={counted} scope={scope} onChange={changeScope} />
              {/* 지역이나 범위가 바뀌면 칩 줄을 접힌 처음 상태로 되돌린다 */}
              <CategoryChips
                key={`${area.slug} ${scope}`}
                categories={categories}
                total={inScope.length}
                selected={selectedCategories}
                onChange={changeCategories}
              />
            </section>
          ) : null}
        </div>

        <div className="restaurants-panel-body" ref={panelBodyRef}>
          {load.status === "loading" ? (
            <p className="restaurants-status" aria-busy="true">
              식당 목록을 불러오고 있어요.
            </p>
          ) : null}
          {load.status === "failed" ? (
            <div className="restaurants-status" role="alert">
              <p>{load.message}</p>
              <ReloadButton onClick={() => setAttempt((count) => count + 1)} />
            </div>
          ) : null}
          {loaded ? (
            <>
              <RestaurantList
                title={`${searching ? "찾은 식당" : scope} ${visible.length.toLocaleString("ko-KR")}곳`}
                restaurants={visible}
                sort={sort}
                onSortChange={setSort}
                open={{ detailPath: (id) => `${listPath}/${id}`, onOpenDetail: rememberListScroll }}
                hidden={restaurantId !== null}
                onHover={setHoveredId}
                placeOf={area.prefectures?.size === 1 ? undefined : placeLabel}
              />
              {elsewhere ? (
                <Navigate to={`/restaurants/${elsewhere.prefecture.toLowerCase()}/${elsewhere.restaurant_id}`} replace />
              ) : null}
              {restaurantId !== null && !elsewhere ? (
                <RestaurantDetailPanel
                  key={restaurantId}
                  restaurantId={restaurantId}
                  listPath={listPath}
                  areaLabel={area.label}
                />
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {loaded ? (
        <section className="restaurants-map-panel" ref={mapPanelRef} aria-label={`${area.label} 식당 지도`}>
          <RestaurantMap
            restaurants={onMap}
            fitRestaurants={restaurants}
            fitRound={fitRound}
            fitByPrefecture={area !== NATION_AREA}
            selectedId={restaurantId}
            hoveredId={hoveredId}
            onSelect={openRestaurant}
            onMove={() => setMoved(true)}
            onShowVisible={moved && restaurantId === null ? showMapArea : undefined}
          />
        </section>
      ) : null}
    </main>
  );
}

// 식당 둘러보기 지역 화면(/restaurants/:area/:restaurantId?): 전국, 지방, 도도부현의 식당을 지도와 목록으로 본다.
// 식당 정보는 목록 자리에 연다. 모르는 지역의 주소는 전국으로 옮긴다
export default function RestaurantRegionPage() {
  const { area: slug = "", restaurantId } = useParams();
  const area = AREA_BY_SLUG.get(slug);
  if (!area) {
    return <Navigate to={`/restaurants/${NATION_AREA.slug}`} replace />;
  }
  return <AreaView area={area} restaurantId={restaurantId ?? null} />;
}
