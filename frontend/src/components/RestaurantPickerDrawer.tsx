import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Coffee, Heart, Utensils } from "lucide-react";

import { getRestaurantDetail } from "../api";
import rightArrowIcon from "../assets/right-arrow.svg";
import type { CandidateSort } from "../lib/restaurantBrowse";
import { useDrawerKeyboard } from "../lib/useDrawerKeyboard";
import type { RestaurantDetail, TripMealFit, TripMealRestaurant, TripRestaurantCandidate } from "../types";
import RestaurantCandidateCard from "./RestaurantCandidateCard";
import RestaurantSortDropdown from "./RestaurantSortDropdown";
import CategoryChips from "./restaurants/CategoryChips";
import { RestaurantDetailView } from "./restaurants/RestaurantDetailPanel";

const CLOSE_ANIMATION_MS = 220;

// 식사 판정별 묶음. 영업시간 미확인·그 시간에 영업 안 함도 고를 수 있지만 경고를 붙인다
const FIT_SECTIONS: Array<{ fit: TripMealFit; title: string; warning: string | null }> = [
  { fit: "open", title: "식사 시간 내내 영업", warning: null },
  { fit: "unknown", title: "영업시간 미확인", warning: "영업시간을 몰라요. 가기 전에 확인해 주세요." },
  { fit: "closed", title: "그 시간에 영업 안 함", warning: "예상 식사 시간에 영업하지 않아요." }
];

// 찜한 식당 묶음은 식사 판정이 섞여 있어, 식사 시간 내내 영업하지 않는 곳은 원래 묶음의 경고를 카드에 적는다
// (판정 이름은 그날 영업시간 줄과 겹쳐 경고 글을 쓴다)
function fitNote(fit: TripMealFit | null): string | undefined {
  return fit === null || fit === "open" ? undefined : FIT_SECTIONS.find((section) => section.fit === fit)!.warning!;
}

// 고르는 대상별 글과 그림: 식당(식사 후보, 장소 페이지의 주변 식당), 카페(장소 페이지의 주변 카페)
const TARGET_TEXT = {
  restaurant: {
    Icon: Utensils,
    list: "주변 식당",
    loading: "주변 식당을 찾고 있어요...",
    empty: "식당이 없어요",
    mapHint: "목록에 없는 식당은",
    picked: "고른 식당"
  },
  cafe: {
    Icon: Coffee,
    list: "주변 카페",
    loading: "주변 카페를 찾고 있어요...",
    empty: "카페가 없어요",
    mapHint: "목록에 없는 카페는",
    picked: "고른 카페"
  }
};

export type RestaurantSearchStatus = "loading" | "error" | "done";

// 창 안에서 연 식당 정보
type DetailLoad =
  | { status: "loading" }
  | { status: "loaded"; data: RestaurantDetail }
  | { status: "failed"; message: string };

// 후보의 음식 종류별 곳 수(많은 순, 같으면 이름순). 종류 칩에 쓴다
function countCategories(candidates: TripRestaurantCandidate[]): Array<{ category: string; count: number }> {
  const counts = new Map<string, number>();
  candidates.forEach((candidate) => {
    counts.set(candidate.restaurant.category, (counts.get(candidate.restaurant.category) ?? 0) + 1);
  });
  return [...counts]
    .map(([category, count]) => ({ category, count }))
    .sort((left, right) => right.count - left.count || left.category.localeCompare(right.category, "ko"));
}

interface RestaurantPickerDrawerProps {
  open: boolean;
  // 고르는 대상: 식당, 카페
  target: keyof typeof TARGET_TEXT;
  // 예: "2일차 점심 식당 고르기"
  title: string;
  // 안내 첫 줄의 찾는 중심 장소 이름("OO 근처")
  near: string;
  // 안내 둘째 줄(예: "고른 식당은 식당·카페 칸에 들어가요", "지금 식당 OO")
  note: ReactNode;
  // 아래쪽 확인 버튼 문구(예: "점심 식당으로 고르기", "이 식당 넣기")
  confirmLabel: string;
  // 지도 장소 정보창 메뉴 항목 문구(목록 아래 안내에 쓴다)
  mapPickLabel: string;
  // 식사 시각을 보내 식사 판정별로 묶는지. 아니면 거리순 한 목록이다
  groupByMealFit: boolean;
  // 날짜를 정해 그날 영업시간을 받았는지
  travelDateKnown: boolean;
  currentRestaurant: TripMealRestaurant | null;
  radiusM: number;
  radiusOptions: readonly number[];
  status: RestaurantSearchStatus;
  errorMessage: string | null;
  // 반경 안의 후보 전부(종류 칩의 곳 수)와, 고른 종류만 남겨 고른 정렬로 놓은 목록의 후보
  candidates: TripRestaurantCandidate[];
  shownCandidates: TripRestaurantCandidate[];
  // 고른 음식 종류들. 비어 있으면 전체
  selectedCategories: string[];
  sort: CandidateSort;
  // 같은 여행에 이미 쓴 식당(Google Place ID → "1일차 저녁", "2일차")
  usedBy: Map<string, string>;
  // 이 여행에 찜한 식당 ID. 반경 안의 찜한 식당은 맨 위 묶음에 먼저 보여 준다
  savedIds: ReadonlySet<string>;
  selectedId: string | null;
  // 고른 식당을 넣지 못한 이유(지도에서 고른 장소 정보를 못 받음, 이미 넣은 장소 등)
  pickError: string | null;
  onRadiusChange: (radiusM: number) => void;
  onCategoriesChange: (selected: string[]) => void;
  onSortChange: (sort: CandidateSort) => void;
  onSelect: (restaurantId: string) => void;
  // 목록 카드에 마우스를 올리거나 떼면 알린다(지도에서 그 후보 핀에 이름표를 띄운다)
  onHover: (restaurantId: string | null) => void;
  onConfirm: (candidate: TripRestaurantCandidate) => void;
  onClose: () => void;
}

// 식당 고르기 창: 중심 반경 안 DB 식당(또는 카페)을 사진·후기 수가 있는 카드로 보여 주고 고른다.
// 음식 종류 칩으로 목록을 거르고 반경 줄 오른쪽의 정렬로 순서를 바꾼다(식사 판정 묶음 안에서).
// 카드의 "후기 보기"로 창 안에서 식당 정보를 연다. 지도에서 직접 고르는 방법도 안내한다
export default function RestaurantPickerDrawer({
  open,
  target,
  title,
  near,
  note,
  confirmLabel,
  mapPickLabel,
  groupByMealFit,
  travelDateKnown,
  currentRestaurant,
  radiusM,
  radiusOptions,
  status,
  errorMessage,
  candidates,
  shownCandidates,
  selectedCategories,
  sort,
  usedBy,
  savedIds,
  selectedId,
  pickError,
  onRadiusChange,
  onCategoriesChange,
  onSortChange,
  onSelect,
  onHover,
  onConfirm,
  onClose
}: RestaurantPickerDrawerProps) {
  const [isMounted, setIsMounted] = useState(open);
  const [isClosing, setIsClosing] = useState(false);
  // 창 안에서 연 식당 정보의 음식점 ID. null이면 목록이다
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailLoad, setDetailLoad] = useState<DetailLoad>({ status: "loading" });
  const selectedItemRef = useRef<HTMLLIElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const backButtonRef = useRef<HTMLButtonElement | null>(null);
  // 식당 정보를 열 때 보던 목록 위치. 목록으로 돌아오면 되살린다
  const listScrollRef = useRef(0);
  // Esc는 식당 정보를 보고 있으면 목록으로 돌아가고, 목록이면 창을 닫는다
  const keyboard = useDrawerKeyboard({
    open: open && isMounted,
    onClose,
    onEscape: () => {
      if (detailId === null) {
        return false;
      }
      backToList();
      return true;
    }
  });

  useEffect(() => {
    if (open) {
      setIsMounted(true);
      setIsClosing(false);
      setDetailId(null);
      listScrollRef.current = 0;
      return;
    }

    if (!isMounted) {
      return;
    }

    setIsClosing(true);
    const timer = window.setTimeout(() => {
      setIsMounted(false);
      setIsClosing(false);
    }, CLOSE_ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [open, isMounted]);

  // 지도에서 마커를 눌러 고른 식당이 목록에서 보이게 한다
  useEffect(() => {
    selectedItemRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedId]);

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

  // 식당 정보는 맨 위부터 보여 주고, 목록으로 돌아오면 보던 위치로 되돌린다.
  // 식당 정보를 열면 누른 "후기 보기"가 목록과 함께 사라지므로 초점을 "목록으로"에 둔다(Esc·Tab이 창 안에서 이어지게)
  useLayoutEffect(() => {
    if (contentRef.current) {
      contentRef.current.scrollTop = detailId === null ? listScrollRef.current : 0;
    }
    if (detailId !== null) {
      backButtonRef.current!.focus();
    }
  }, [detailId]);

  if (!isMounted) {
    return null;
  }

  const text = TARGET_TEXT[target];
  const selected = candidates.find((candidate) => candidate.restaurant.restaurant_id === selectedId) ?? null;
  const widest = radiusOptions[radiusOptions.length - 1];
  // 찜한 식당은 맨 위 묶음에 모으고 원래 묶음에서는 뺀다. 묶음 안 순서는 고른 정렬 그대로다
  const isSaved = (candidate: TripRestaurantCandidate) => savedIds.has(candidate.restaurant.restaurant_id);
  const others = shownCandidates.filter((candidate) => !isSaved(candidate));
  const sections = [
    { key: "saved", title: "찜한 식당", warning: null, saved: true, items: shownCandidates.filter(isSaved) },
    ...(groupByMealFit
      ? FIT_SECTIONS.map((section) => ({
          key: section.fit,
          title: section.title,
          warning: section.warning,
          saved: false,
          items: others.filter((candidate) => candidate.meal_fit === section.fit)
        }))
      : [{ key: "all", title: text.list, warning: null, saved: false, items: others }])
  ];
  const detailOpen = detailId !== null;

  // "후기 보기": 그 식당을 고르고 창 안에서 식당 정보를 연다
  // 식당 정보를 열면 목록 카드가 사라져 마우스를 뗀 것으로 본다
  function showDetail(restaurantId: string) {
    listScrollRef.current = contentRef.current!.scrollTop;
    onSelect(restaurantId);
    onHover(null);
    setDetailId(restaurantId);
  }

  // 식당 정보에서 목록으로 돌아간다. 식당 정보와 함께 사라지는 초점은 닫기 버튼으로 옮긴다(다음 Esc·Tab이 창 안에서 이어지게)
  function backToList() {
    setDetailId(null);
    keyboard.closeButtonRef.current!.focus();
  }

  // 정렬을 바꾸면 새 순서의 맨 위부터 보여 준다
  function changeSort(nextSort: CandidateSort) {
    contentRef.current!.scrollTop = 0;
    onSortChange(nextSort);
  }

  function candidateBadges(restaurant: TripMealRestaurant): string[] {
    const usedLabel = usedBy.get(restaurant.google_place_id);
    return [
      restaurant.google_place_id === currentRestaurant?.google_place_id ? "지금 식당" : null,
      usedLabel ? `${usedLabel}에 있음` : null
    ].filter((badge): badge is string => badge !== null);
  }

  return (
    <div
      className={`airport-drawer-root restaurant-picker ${isClosing ? "is-closing" : "is-open"}`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <button type="button" className="airport-drawer-backdrop" onClick={onClose} aria-label={`${title} 닫기`} />
      <aside
        ref={keyboard.panelRef}
        className={`airport-drawer-panel ${detailOpen ? "is-detail" : ""}`.trim()}
        onKeyDown={keyboard.onKeyDown}
      >
        <header className="airport-drawer-header">
          <div>
            <h3>{title}</h3>
          </div>
          <button ref={keyboard.closeButtonRef} type="button" className="airport-drawer-close" onClick={onClose} aria-label="닫기">
            <img className="airport-drawer-close-icon" src={rightArrowIcon} alt="" aria-hidden="true" />
          </button>
        </header>

        {/* 식당 정보를 여는 동안은 후기 자리를 넓히려고 안내·반경·종류 줄을 숨긴다 */}
        {detailOpen ? null : (
          <>
            <div className="airport-drawer-current-airport" aria-live="polite">
              <text.Icon className="airport-drawer-current-airport-icon" aria-hidden="true" />
              <div className="restaurant-picker-subtitle">
                <p className="restaurant-picker-near">
                  <strong>{near}</strong> 근처
                </p>
                <p className="restaurant-picker-note">{note}</p>
              </div>
            </div>

            <div className="restaurant-picker-filters">
              <div className="restaurant-picker-toolbar">
                <div className="restaurant-radius-row" role="group" aria-label="찾는 반경">
                  {radiusOptions.map((radius) => (
                    <button
                      key={radius}
                      type="button"
                      className={`restaurant-radius-chip ${radius === radiusM ? "is-selected" : ""}`.trim()}
                      aria-pressed={radius === radiusM}
                      onClick={() => onRadiusChange(radius)}
                    >
                      {radius / 1000}km
                    </button>
                  ))}
                </div>
                <RestaurantSortDropdown value={sort} onChange={changeSort} />
              </div>
              {status === "done" && candidates.length > 0 ? (
                <div className="restaurant-picker-chips">
                  <CategoryChips
                    categories={countCategories(candidates)}
                    total={candidates.length}
                    selected={selectedCategories}
                    onChange={onCategoriesChange}
                  />
                </div>
              ) : null}
            </div>
          </>
        )}

        <div className="airport-drawer-content" ref={contentRef}>
          {detailOpen ? (
            <div className="restaurant-picker-detail">
              <button ref={backButtonRef} type="button" className="restaurants-back restaurant-picker-back" onClick={backToList}>
                <ArrowLeft aria-hidden="true" />
                목록으로
              </button>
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
            </div>
          ) : (
            <>
              {status === "loading" ? (
                <section className="airport-drawer-empty">
                  <p>{text.loading}</p>
                </section>
              ) : null}
              {status === "error" ? (
                <section className="airport-drawer-empty">
                  <p>{errorMessage}</p>
                </section>
              ) : null}
              {status === "done" && candidates.length === 0 ? (
                <section className="airport-drawer-empty">
                  <p>
                    {radiusM / 1000}km 안에 {text.empty}.{radiusM < widest ? " 반경을 넓혀 보세요." : ""}
                  </p>
                </section>
              ) : null}
              {status === "done" && candidates.length > 0 && !travelDateKnown ? (
                <p className="restaurant-map-hint">날짜를 정하면 그날 영업시간을 볼 수 있어요.</p>
              ) : null}
              {status === "done" && shownCandidates.some((candidate) => candidate.photo_url) ? (
                <p className="photo-credit photo-credit--list">사진: Google Maps</p>
              ) : null}
              {status === "done"
                ? sections.map((section) =>
                    section.items.length === 0 ? null : (
                      <section
                        key={section.key}
                        className={`airport-drawer-section ${section.saved ? "restaurant-saved-section" : ""}`.trim()}
                        aria-label={section.title}
                      >
                        <h4>
                          {section.saved ? <Heart aria-hidden="true" /> : null}
                          {section.title} <span className="restaurant-section-count">{section.items.length}</span>
                        </h4>
                        {section.warning ? <p className="restaurant-section-warning">{section.warning}</p> : null}
                        <ul className="airport-option-list">
                          {section.items.map((candidate) => {
                            const { restaurant } = candidate;
                            const isSelected = restaurant.restaurant_id === selectedId;
                            return (
                              <li
                                key={restaurant.restaurant_id}
                                ref={isSelected ? selectedItemRef : undefined}
                                onMouseEnter={() => onHover(restaurant.restaurant_id)}
                                onMouseLeave={() => onHover(null)}
                              >
                                <RestaurantCandidateCard
                                  candidate={candidate}
                                  badges={candidateBadges(restaurant)}
                                  saved={section.saved}
                                  fitNote={section.saved ? fitNote(candidate.meal_fit) : undefined}
                                  travelDateKnown={travelDateKnown}
                                  selected={isSelected}
                                  onSelect={() => onSelect(restaurant.restaurant_id)}
                                  onShowDetail={() => showDetail(restaurant.restaurant_id)}
                                />
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    )
                  )
                : null}
              <p className="restaurant-map-hint">
                {text.mapHint} 지도에서 장소를 누른 뒤 "일정에 담기"의 "{mapPickLabel}"로 고를 수 있어요. 영업시간은
                미확인으로 들어가요.
              </p>
            </>
          )}
          {pickError ? <p className="trip-action-error">{pickError}</p> : null}
        </div>

        {selected ? (
          <footer className="airport-drawer-footer">
            <div className="airport-drawer-selection-card">
              <div className="airport-drawer-selection-body">
                <p className="airport-drawer-selection-label">{text.picked}</p>
                <p className="airport-drawer-selection-value">{selected.restaurant.name}</p>
              </div>
            </div>
            <button type="button" className="airport-drawer-confirm" onClick={() => onConfirm(selected)}>
              {confirmLabel}
            </button>
          </footer>
        ) : null}
      </aside>
    </div>
  );
}
