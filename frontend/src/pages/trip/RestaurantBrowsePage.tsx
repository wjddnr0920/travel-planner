import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Heart, RotateCcw, Utensils } from "lucide-react";

import { getRestaurantDetail, listRegionRestaurants, listSavedRestaurants, saveRestaurant, unsaveRestaurant } from "../../api";
import PlannerLayout from "../../components/planner/PlannerLayout";
import CategoryChips from "../../components/restaurants/CategoryChips";
import { RestaurantDetailView } from "../../components/restaurants/RestaurantDetailPanel";
import RestaurantList from "../../components/restaurants/RestaurantList";
import RestaurantMap from "../../components/restaurants/RestaurantMap";
import RestaurantScopeTabs from "../../components/restaurants/RestaurantScopeTabs";
import { RESTAURANT_SCOPES, countCategories, sortRestaurants, type RestaurantSort } from "../../lib/restaurantBrowse";
import type { RegionRestaurant, RestaurantDetail } from "../../types";

type Load<T> = { status: "loading" } | { status: "loaded"; data: T } | { status: "failed"; message: string };

// 찜한 식당 목록에서 restaurantId 하나를 넣거나 뺀 새 목록
function withSaved(ids: ReadonlySet<string>, restaurantId: string, saved: boolean): Set<string> {
  const next = new Set(ids);
  if (saved) {
    next.add(restaurantId);
  } else {
    next.delete(restaurantId);
  }
  return next;
}

interface RestaurantBrowsePageProps {
  tripId: string;
  rail: ReactNode;
  // 사이드바 머리(서비스 이름·여행 제목·새 여행 만들기)
  headTop: ReactNode;
  // 맨 위 줄: 실행 진행 상태나 돌아가기(BrowseStrip)
  strip: ReactNode;
  // 여행 지역 이름(예: 도쿄)과 식당 목록을 부르는 DB의 영어 이름(예: Tokyo)
  prefecture: string;
  region: string;
}

// 여행의 식당 둘러보기(/trips/:tripId/:stage?browse=restaurants): 여행 지역 식당을 식당 둘러보기 지역 화면처럼
// 범위 탭·종류 칩·정렬로 보고, 카드 사진 위 하트로 이 여행에 찜해 둔다. 카드나 지도 마커를 누르면 패널 안에서
// 식당 정보(후기 먼저)를 연다. 지도는 사이드바 오른쪽의 보이는 곳에 그 지역 식당을 찍는다
export default function RestaurantBrowsePage({ tripId, rail, headTop, strip, prefecture, region }: RestaurantBrowsePageProps) {
  const [load, setLoad] = useState<Load<RegionRestaurant[]>>({ status: "loading" });
  // 다시 시도할 때 늘려서 다시 불러온다
  const [attempt, setAttempt] = useState(0);
  const [scope, setScope] = useState(RESTAURANT_SCOPES[0]);
  // 고른 종류들. 비어 있으면 전체
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [sort, setSort] = useState<RestaurantSort>("posts");
  // 패널 안에서 연 식당 정보의 음식점 ID. null이면 목록이다
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailLoad, setDetailLoad] = useState<Load<RestaurantDetail>>({ status: "loading" });
  // 이 여행에 찜한 식당 ID. 불러오기 전이거나 불러오지 못했으면 null이고 하트를 숨긴다
  const [savedIds, setSavedIds] = useState<ReadonlySet<string> | null>(null);
  const [savedError, setSavedError] = useState<string | null>(null);
  const browseRef = useRef<HTMLDivElement>(null);
  // 식당 정보를 열기 전 목록을 보던 사이드바 스크롤 위치
  const listScrollRef = useRef(0);

  // 지역 식당 목록. 식당이 있는 첫 범위를 연다
  useEffect(() => {
    const controller = new AbortController();
    setLoad({ status: "loading" });
    listRegionRestaurants(region, controller.signal)
      .then(({ restaurants }) => {
        const firstScope = RESTAURANT_SCOPES.find((item) => restaurants.some((restaurant) => restaurant.scope === item));
        setScope(firstScope ?? RESTAURANT_SCOPES[0]);
        setLoad({ status: "loaded", data: restaurants });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoad({ status: "failed", message: error instanceof Error ? error.message : "식당 목록을 불러오지 못했어요." });
      });
    return () => controller.abort();
  }, [region, attempt]);

  useEffect(() => {
    const controller = new AbortController();
    listSavedRestaurants(tripId, controller.signal)
      .then(({ restaurant_ids }) => setSavedIds(new Set(restaurant_ids)))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setSavedError(error instanceof Error ? error.message : "찜한 식당을 불러오지 못했어요.");
      });
    return () => controller.abort();
  }, [tripId]);

  useEffect(() => {
    if (detailId === null) {
      return;
    }
    const controller = new AbortController();
    setDetailLoad({ status: "loading" });
    getRestaurantDetail(detailId, controller.signal)
      .then((data) => setDetailLoad({ status: "loaded", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setDetailLoad({ status: "failed", message: error instanceof Error ? error.message : "식당 정보를 불러오지 못했어요." });
      });
    return () => controller.abort();
  }, [detailId]);

  // 식당 정보는 사이드바 맨 위부터 보여 주고, 목록으로 돌아오면 보던 위치로 되돌린다
  useLayoutEffect(() => {
    browseRef.current!.closest(".plan-sidebar")!.scrollTop = detailId === null ? listScrollRef.current : 0;
  }, [detailId]);

  const restaurants = useMemo(() => (load.status === "loaded" ? load.data : []), [load]);
  const inScope = useMemo(() => restaurants.filter((restaurant) => restaurant.scope === scope), [restaurants, scope]);
  const categories = useMemo(() => countCategories(inScope), [inScope]);
  // 지도에도 넘기니 탭·칩이 바뀔 때만 새로 만든다
  const visible = useMemo(
    () =>
      inScope.filter(
        (restaurant) => selectedCategories.length === 0 || selectedCategories.includes(restaurant.category)
      ),
    [inScope, selectedCategories]
  );
  const sorted = useMemo(() => sortRestaurants(visible, sort), [visible, sort]);
  const hasRestaurants = load.status === "loaded" && restaurants.length > 0;

  // 카드나 지도 마커를 누르면 식당 정보를 연다. 목록에서 열 때만 보던 위치를 기억한다(정보를 연 채 다른 마커를 누를 수 있다)
  function openDetail(restaurantId: string) {
    if (detailId === null) {
      listScrollRef.current = browseRef.current!.closest(".plan-sidebar")!.scrollTop;
    }
    setDetailId(restaurantId);
  }

  function changeScope(next: string) {
    setScope(next);
    setSelectedCategories([]);
  }

  // 하트를 누르면 바로 바꿔 보여 주고 서버에 저장한다. 저장하지 못하면 되돌리고 이유를 보여 준다
  function toggleSaved(restaurantId: string) {
    const wasSaved = savedIds!.has(restaurantId);
    setSavedError(null);
    setSavedIds((current) => withSaved(current!, restaurantId, !wasSaved));
    (wasSaved ? unsaveRestaurant : saveRestaurant)(tripId, restaurantId).catch((error: unknown) => {
      setSavedIds((current) => withSaved(current!, restaurantId, wasSaved));
      setSavedError(error instanceof Error ? error.message : "찜을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
    });
  }

  return (
    <PlannerLayout
      rail={rail}
      sidebar={
        <>
          {headTop}
          <div className="trip-browse" ref={browseRef}>
            {strip}
            <div className="trip-browse-title">
              <h2>{prefecture} 식당 둘러보기</h2>
              {savedIds ? (
                <span className="trip-browse-saved">
                  <Heart aria-hidden="true" />
                  찜한 식당 {savedIds.size}곳
                </span>
              ) : null}
            </div>
            <p className="trip-browse-help">마음에 드는 식당은 하트로 찜해 두세요. 이 여행에만 저장돼요.</p>
            {savedError ? <p className="trip-action-error">{savedError}</p> : null}

            {load.status === "loading" ? (
              <p className="restaurants-status" aria-busy="true">
                식당 목록을 불러오고 있어요.
              </p>
            ) : null}
            {load.status === "failed" ? (
              <div className="restaurants-status" role="alert">
                <p>{load.message}</p>
                <button type="button" className="restaurants-retry" onClick={() => setAttempt((count) => count + 1)}>
                  <RotateCcw aria-hidden="true" />
                  다시 불러오기
                </button>
              </div>
            ) : null}
            {load.status === "loaded" && restaurants.length === 0 ? (
              <p className="restaurants-status">아직 이 지역 식당이 없어요.</p>
            ) : null}

            {hasRestaurants ? (
              <>
                {/* 식당 정보를 여는 동안은 정보가 바로 보이게 탭·칩을 숨긴다 */}
                {detailId === null ? (
                  <>
                    <RestaurantScopeTabs restaurants={restaurants} scope={scope} onChange={changeScope} />
                    {/* 범위가 바뀌면 칩 줄을 접힌 처음 상태로 되돌린다 */}
                    <CategoryChips
                      key={scope}
                      categories={categories}
                      total={inScope.length}
                      selected={selectedCategories}
                      onChange={setSelectedCategories}
                    />
                  </>
                ) : null}
                <RestaurantList
                  title={`${scope} ${visible.length.toLocaleString("ko-KR")}곳`}
                  restaurants={sorted}
                  sort={sort}
                  onSortChange={setSort}
                  open={{ onOpen: openDetail }}
                  hidden={detailId !== null}
                  saved={savedIds ? { ids: savedIds, onToggle: toggleSaved } : undefined}
                />
                {detailId !== null ? (
                  <section className="trip-browse-detail" aria-label="식당 정보">
                    <div className="trip-browse-detail-actions">
                      <button type="button" className="restaurants-back trip-browse-back" onClick={() => setDetailId(null)}>
                        <ArrowLeft aria-hidden="true" />
                        목록으로
                      </button>
                      {savedIds ? (
                        <button
                          type="button"
                          className="trip-browse-detail-save"
                          aria-pressed={savedIds.has(detailId)}
                          onClick={() => toggleSaved(detailId)}
                        >
                          <Heart aria-hidden="true" />
                          {savedIds.has(detailId) ? "찜했어요" : "찜하기"}
                        </button>
                      ) : null}
                    </div>
                    {detailLoad.status === "loading" ? (
                      <p className="restaurants-status" aria-busy="true">
                        식당 정보를 불러오고 있어요.
                      </p>
                    ) : null}
                    {detailLoad.status === "failed" ? (
                      <p className="restaurants-status" role="alert">
                        {detailLoad.message}
                      </p>
                    ) : null}
                    {detailLoad.status === "loaded" ? <RestaurantDetailView detail={detailLoad.data} compact /> : null}
                  </section>
                ) : null}
              </>
            ) : null}
          </div>
        </>
      }
      map={
        hasRestaurants ? (
          <div className="trip-browse-map">
            <RestaurantMap restaurants={visible} selectedId={detailId} onSelect={openDetail} />
            <p className="trip-browse-map-chip">
              <Utensils aria-hidden="true" />
              식당 둘러보기 중
            </p>
          </div>
        ) : null
      }
    />
  );
}
