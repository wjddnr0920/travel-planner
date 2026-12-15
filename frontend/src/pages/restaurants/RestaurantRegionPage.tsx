import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Search } from "lucide-react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";

import { listRegionRestaurants } from "../../api";
import AiCreditChip from "../../components/AiCreditChip";
import BrandLogo from "../../components/BrandLogo";
import ReloadButton from "../../components/ReloadButton";
import AccountSlot from "../../components/auth/AccountSlot";
import CategoryChips from "../../components/restaurants/CategoryChips";
import RestaurantDetailPanel from "../../components/restaurants/RestaurantDetailPanel";
import RestaurantList from "../../components/restaurants/RestaurantList";
import RestaurantMap from "../../components/restaurants/RestaurantMap";
import RestaurantScopeTabs from "../../components/restaurants/RestaurantScopeTabs";
import { usePageTitle } from "../../lib/pageTitle";
import { PREFECTURE_BY_SLUG, PREFECTURE_ENGLISH_BY_CODE, REGION_BY_ID, type PrefectureOption } from "../../lib/prefectures";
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

interface RegionViewProps {
  prefecture: PrefectureOption;
  // 주소의 도도부현 이름(영문 소문자)
  slug: string;
  restaurantId: string | null;
}

// 넓은 화면(1081px 이상)은 왼쪽 패널과 화면 끝까지 채운 지도다: 패널 머리(지역 바)는 고정하고 본문(목록·식당 정보)만 스크롤한다.
// 좁은 화면은 패널 상자 없이 지역 바 · 지도 · 목록 순으로 쌓고 문서를 스크롤한다. 배치는 CSS가 화면 폭으로 가린다
function RegionView({ prefecture, slug, restaurantId }: RegionViewProps) {
  const navigate = useNavigate();
  const [load, setLoad] = useState<RestaurantsLoad>({ status: "loading" });
  // 다시 시도할 때 늘려서 다시 불러온다
  const [attempt, setAttempt] = useState(0);
  const [scope, setScope] = useState(RESTAURANT_SCOPES[0]);
  // 고른 종류들. 비어 있으면 전체
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [sort, setSort] = useState<RestaurantSort>("posts");
  const [query, setQuery] = useState("");
  // 목록에서 마우스를 올린 식당. 지도에 그 식당 이름을 띄운다
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const panelBodyRef = useRef<HTMLDivElement>(null);
  const mapPanelRef = useRef<HTMLElement>(null);
  // 식당 정보를 열기 전 목록을 보던 스크롤 위치. 넓은 화면은 패널 본문이, 좁은 화면은 문서가 스크롤된다
  const listScrollRef = useRef({ panel: 0, page: 0 });
  const listPath = `/restaurants/${slug}`;
  const regionLabel = REGION_BY_ID.get(prefecture.regionId)!.label;
  usePageTitle(`${prefecture.label} 식당`);

  // 식당 정보 주소로 들어오면 그 식당의 큰 범위를, 아니면 식당이 있는 첫 범위를 연다(처음 불러올 때만 정한다)
  useEffect(() => {
    const controller = new AbortController();
    setLoad({ status: "loading" });
    listRegionRestaurants(PREFECTURE_ENGLISH_BY_CODE[prefecture.code], controller.signal)
      .then(({ restaurants }) => {
        const opened = restaurants.find((restaurant) => restaurant.restaurant_id === restaurantId);
        const firstScope = RESTAURANT_SCOPES.find((item) => restaurants.some((restaurant) => restaurant.scope === item));
        setScope(opened?.scope ?? firstScope ?? RESTAURANT_SCOPES[0]);
        setLoad({ status: "loaded", data: restaurants });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoad({ status: "failed", message: error instanceof Error ? error.message : "식당 목록을 불러오지 못했어요." });
      });
    return () => controller.abort();
  }, [prefecture, attempt]);

  // 탭·칩·검색·정렬을 바꾸면 새 목록을 처음부터 보여 준다(넓은 화면에서는 목록을 내린 채로도 바꿀 수 있다)
  useLayoutEffect(() => {
    panelBodyRef.current!.scrollTop = 0;
  }, [scope, selectedCategories, query, sort]);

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

  const restaurants = useMemo(() => (load.status === "loaded" ? load.data : []), [load]);
  const inScope = useMemo(() => restaurants.filter((restaurant) => restaurant.scope === scope), [restaurants, scope]);
  const categories = useMemo(() => countCategories(inScope), [inScope]);
  // 이름으로 찾는 동안은 탭·종류와 상관없이 지역 전체에서 찾는다. 이름만 아는 가게는 어느 탭에 있는지 모른다
  const searching = query.trim() !== "";
  // 지도에도 넘기니 탭·칩·검색이 바뀔 때만 새로 만든다
  const visible = useMemo(
    () =>
      searching
        ? restaurants.filter((restaurant) => matchesName(restaurant, query))
        : inScope.filter(
            (restaurant) => selectedCategories.length === 0 || selectedCategories.includes(restaurant.category)
          ),
    [searching, restaurants, query, inScope, selectedCategories]
  );
  const sorted = useMemo(() => sortRestaurants(visible, sort), [visible, sort]);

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

  function changeQuery(next: string) {
    setQuery(next);
    closeDetail();
  }

  const isEmptyRegion = load.status === "loaded" && restaurants.length === 0;
  const hasRestaurants = load.status === "loaded" && !isEmptyRegion;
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
          <section className="restaurants-region-bar" aria-labelledby="restaurants-region-title">
            <div className="restaurants-region-top">
              <div className="restaurants-region-heading">
                <Link className="restaurants-back" to="/restaurants">
                  <ArrowLeft aria-hidden="true" />
                  지역 다시 고르기
                </Link>
                <h1 id="restaurants-region-title">
                  {prefecture.label}
                  <span className="restaurants-region-meta">
                    {regionLabel}
                    {load.status === "loaded" ? ` · 식당 ${restaurants.length.toLocaleString("ko-KR")}곳` : ""}
                  </span>
                </h1>
              </div>
              {hasRestaurants ? (
                <div className="restaurants-name-search">
                  <Search aria-hidden="true" />
                  <input
                    type="search"
                    aria-label={`${prefecture.label} 식당 이름으로 찾기`}
                    placeholder="식당 이름으로 찾기"
                    value={query}
                    onChange={(event) => changeQuery(event.target.value)}
                  />
                </div>
              ) : null}
            </div>

            {hasRestaurants ? (
              <>
                <RestaurantScopeTabs restaurants={restaurants} scope={scope} onChange={changeScope} />
                {/* 범위가 바뀌면 칩 줄을 접힌 처음 상태로 되돌린다 */}
                <CategoryChips
                  key={scope}
                  categories={categories}
                  total={inScope.length}
                  selected={selectedCategories}
                  onChange={changeCategories}
                />
              </>
            ) : null}
          </section>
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
          {isEmptyRegion ? (
            <div className="restaurants-status">
              <p>아직 이 지역 식당이 없어요.</p>
              <Link className="restaurants-back" to="/restaurants">
                다른 지역 고르기
              </Link>
            </div>
          ) : null}
          {hasRestaurants ? (
            <>
              <RestaurantList
                title={`${searching ? "찾은 식당" : scope} ${visible.length.toLocaleString("ko-KR")}곳`}
                restaurants={sorted}
                sort={sort}
                onSortChange={setSort}
                open={{ detailPath: (id) => `${listPath}/${id}`, onOpenDetail: rememberListScroll }}
                hidden={restaurantId !== null}
                onHover={setHoveredId}
              />
              {restaurantId !== null ? (
                <RestaurantDetailPanel
                  key={restaurantId}
                  restaurantId={restaurantId}
                  prefectureSlug={slug}
                  prefectureLabel={prefecture.label}
                />
              ) : null}
            </>
          ) : null}
        </div>
      </div>

      {hasRestaurants ? (
        <section className="restaurants-map-panel" ref={mapPanelRef} aria-label={`${prefecture.label} 식당 지도`}>
          <RestaurantMap restaurants={visible} selectedId={restaurantId} hoveredId={hoveredId} onSelect={openRestaurant} />
        </section>
      ) : null}
    </main>
  );
}

// 식당 둘러보기 지역 화면(/restaurants/:prefecture/:restaurantId?). 식당 정보는 목록 자리에 연다
export default function RestaurantRegionPage() {
  const { prefecture: slug = "", restaurantId } = useParams();
  const prefecture = PREFECTURE_BY_SLUG.get(slug);
  if (!prefecture) {
    return <Navigate to="/restaurants" replace />;
  }
  // 지역이 바뀌면 탭·칩·검색을 처음으로 돌린다
  return <RegionView key={slug} prefecture={prefecture} slug={slug} restaurantId={restaurantId ?? null} />;
}
