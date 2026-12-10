import { type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Coffee, Utensils } from "lucide-react";

import rightArrowIcon from "../assets/right-arrow.svg";
import { formatDistance, formatOpeningIntervals } from "../lib/tripFormat";
import type { TripMealFit, TripMealRestaurant, TripRestaurantCandidate } from "../types";

const CLOSE_ANIMATION_MS = 220;

// 식사 판정별 묶음. 영업시간 미확인·그 시간에 영업 안 함도 고를 수 있지만 경고를 붙인다
const FIT_SECTIONS: Array<{ fit: TripMealFit; title: string; warning: string | null }> = [
  { fit: "open", title: "식사 시간 내내 영업", warning: null },
  { fit: "unknown", title: "영업시간 미확인", warning: "영업시간을 몰라요. 가기 전에 확인해 주세요." },
  { fit: "closed", title: "그 시간에 영업 안 함", warning: "예상 식사 시간에 영업하지 않아요." }
];

// 고르는 대상별 글과 그림: 식당(식사 후보, 직접 일정의 식당 칸), 카페·바(직접 일정의 카페·바 칸)
const TARGET_TEXT = {
  restaurant: {
    Icon: Utensils,
    list: "주변 식당",
    loading: "주변 식당을 찾고 있어요...",
    empty: "식당이 없어요",
    mapHint: "목록에 없는 식당은",
    picked: "고른 식당"
  },
  cafe_bar: {
    Icon: Coffee,
    list: "주변 카페·바",
    loading: "주변 카페·바를 찾고 있어요...",
    empty: "카페·바가 없어요",
    mapHint: "목록에 없는 카페·바는",
    picked: "고른 곳"
  }
};

// Google 지도에서 식당 보기(사진·리뷰 등). 장소 ID로 연다
function googleMapsUrl(restaurant: TripMealRestaurant): string {
  const params = new URLSearchParams({ api: "1", query: restaurant.name, query_place_id: restaurant.google_place_id });
  return `https://www.google.com/maps/search/?${params.toString()}`;
}

export type RestaurantSearchStatus = "loading" | "error" | "done";

interface RestaurantPickerDrawerProps {
  open: boolean;
  // 고르는 대상: 식당, 카페·바
  target: keyof typeof TARGET_TEXT;
  // 예: "2일차 점심 식당 고르기"
  title: string;
  // 제목 아래 안내(예: "기온 근처 · 지금 식당 OO")
  subtitle: ReactNode;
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
  candidates: TripRestaurantCandidate[];
  // 같은 여행에 이미 쓴 식당(Google Place ID → "1일차 저녁", "2일차")
  usedBy: Map<string, string>;
  selectedId: string | null;
  // 고른 식당을 넣지 못한 이유(지도에서 고른 장소 정보를 못 받음, 이미 넣은 장소 등)
  pickError: string | null;
  onRadiusChange: (radiusM: number) => void;
  onSelect: (restaurantId: string) => void;
  onConfirm: (candidate: TripRestaurantCandidate) => void;
  onClose: () => void;
}

// 식당 고르기 창: 중심 반경 안 DB 식당(또는 카페·바)을 보여 주고 고른다. 지도에서 직접 고르는 방법도 안내한다
export default function RestaurantPickerDrawer({
  open,
  target,
  title,
  subtitle,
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
  usedBy,
  selectedId,
  pickError,
  onRadiusChange,
  onSelect,
  onConfirm,
  onClose
}: RestaurantPickerDrawerProps) {
  const [isMounted, setIsMounted] = useState(open);
  const [isClosing, setIsClosing] = useState(false);
  const selectedItemRef = useRef<HTMLLIElement | null>(null);

  useEffect(() => {
    if (open) {
      setIsMounted(true);
      setIsClosing(false);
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

  if (!isMounted) {
    return null;
  }

  const text = TARGET_TEXT[target];
  const selected = candidates.find((candidate) => candidate.restaurant.restaurant_id === selectedId) ?? null;
  const widest = radiusOptions[radiusOptions.length - 1];
  const sections = groupByMealFit
    ? FIT_SECTIONS.map((section) => ({
        ...section,
        items: candidates.filter((candidate) => candidate.meal_fit === section.fit)
      }))
    : [{ fit: "all", title: text.list, warning: null, items: candidates }];

  function handleCardKeyDown(event: ReactKeyboardEvent<HTMLDivElement>, restaurantId: string) {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }
    event.preventDefault();
    onSelect(restaurantId);
  }

  return (
    <div className={`airport-drawer-root ${isClosing ? "is-closing" : "is-open"}`} role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="airport-drawer-backdrop" onClick={onClose} aria-label={`${title} 닫기`} />
      <aside className="airport-drawer-panel">
        <header className="airport-drawer-header">
          <div>
            <h3>{title}</h3>
          </div>
          <button type="button" className="airport-drawer-close" onClick={onClose} aria-label="닫기">
            <img className="airport-drawer-close-icon" src={rightArrowIcon} alt="" aria-hidden="true" />
          </button>
        </header>

        <div className="airport-drawer-current-airport" aria-live="polite">
          <text.Icon className="airport-drawer-current-airport-icon" aria-hidden="true" />
          <p className="airport-drawer-current-airport-text">{subtitle}</p>
        </div>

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

        <div className="airport-drawer-content">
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
          {status === "done"
            ? sections.map((section) =>
                section.items.length === 0 ? null : (
                  <section key={section.fit} className="airport-drawer-section" aria-label={section.title}>
                    <h4>
                      {section.title} <span className="restaurant-section-count">{section.items.length}</span>
                    </h4>
                    {section.warning ? <p className="restaurant-section-warning">{section.warning}</p> : null}
                    <ul className="airport-option-list">
                      {section.items.map((candidate) => {
                        const { restaurant } = candidate;
                        const isSelected = restaurant.restaurant_id === selectedId;
                        const isCurrent = restaurant.google_place_id === currentRestaurant?.google_place_id;
                        const usedLabel = usedBy.get(restaurant.google_place_id);
                        return (
                          <li key={restaurant.restaurant_id} ref={isSelected ? selectedItemRef : undefined}>
                            <div
                              role="button"
                              tabIndex={0}
                              className={`airport-option-card ${isSelected ? "is-selected" : ""}`.trim()}
                              onClick={() => onSelect(restaurant.restaurant_id)}
                              onKeyDown={(event) => handleCardKeyDown(event, restaurant.restaurant_id)}
                            >
                              <div className="airport-option-card-head">
                                <div className="airport-code-chip">{formatDistance(candidate.distance_m)}</div>
                                {isCurrent ? <span className="trip-badge">지금 식당</span> : null}
                                {usedLabel ? <span className="trip-badge">{usedLabel}에 있음</span> : null}
                                <span className={`airport-radio ${isSelected ? "is-selected" : ""}`.trim()} aria-hidden="true" />
                              </div>
                              <h5>{restaurant.name}</h5>
                              {restaurant.label ? <p className="restaurant-option-meta">{restaurant.label}</p> : null}
                              {travelDateKnown ? (
                                <p className="restaurant-option-meta">{formatOpeningIntervals(restaurant.opening_intervals)}</p>
                              ) : null}
                              <a
                                className="restaurant-option-link"
                                href={googleMapsUrl(restaurant)}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(event) => event.stopPropagation()}
                              >
                                Google 지도에서 보기
                              </a>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                )
              )
            : null}
          <p className="restaurant-map-hint">
            {text.mapHint} 지도에서 장소를 누른 뒤 "일정에 담기"의 "{mapPickLabel}"로 고를 수 있어요. 영업시간은 미확인으로
            들어가요.
          </p>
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
