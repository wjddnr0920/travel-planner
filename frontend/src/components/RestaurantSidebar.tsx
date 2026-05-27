import { useMemo, useState } from "react";
import { ChevronDown, Map as MapIcon, MapPin, Plus, Search, SlidersHorizontal, X } from "lucide-react";

import { usePlaceVisuals } from "../hooks/usePlaceVisuals";
import type { CommunityPlaceMarker, PlaceRegistryItem } from "../types";

const RESTAURANT_CATEGORIES = [
  "라멘",
  "돈카츠",
  "우동",
  "스시",
  "스테이크",
  "야키니쿠",
  "카레",
  "이자카야",
  "카페",
  "장어",
  "야키토리",
  "닭요리",
  "소바",
  "디저트",
  "양식",
  "중식",
  "오코노미야키",
  "해산물",
  "튀김",
  "가이세키",
  "일식",
  "한식",
  "기타"
] as const;
type RestaurantCategory = (typeof RESTAURANT_CATEGORIES)[number];
const RESTAURANT_CATEGORY_BY_LABEL: Record<string, RestaurantCategory> = {
  "일본라면 전문식당": "라멘",
  "탄탄면 전문점": "라멘",
  "돈까스 전문식당": "돈카츠",
  "일본식 된장 돈까스 전문점": "돈카츠",
  "우동 전문점": "우동",
  "스시/초밥집": "스시",
  "회전초밥집": "스시",
  "스테이크 전문점": "스테이크",
  "야키니쿠 전문식당": "야키니쿠",
  "양고기 바베큐 전문점": "야키니쿠",
  "일본식 카레 전문식당": "카레",
  "이자카야": "이자카야",
  "술집": "이자카야",
  "맥주 전문점": "이자카야",
  "비어홀": "이자카야",
  "양조장 주점": "이자카야",
  "카페": "카페",
  "커피숍/커피 전문점": "카페",
  "전통 찻집": "카페",
  "청량음료 판매점": "카페",
  "민물장어 요리 전문식당": "장어",
  "바다장어 요리 전문식당": "장어",
  "꼬치구이 전문식당": "야키토리",
  "닭요리전문점": "닭요리",
  "소바 전문점": "소바",
  "제과점": "디저트",
  "일본식 제과점": "디저트",
  "프랑스 제과점": "디저트",
  "케이크 전문점": "디저트",
  "아이스크림 가게": "디저트",
  "피자 전문점": "양식",
  "이탈리아 음식점": "양식",
  "서양음식전문점": "양식",
  "일본식 서양 음식점": "양식",
  "프랑스 음식점": "양식",
  "고급 프렌치 레스토랑": "양식",
  "햄버거 전문점": "양식",
  "중국 음식점": "중식",
  "광동 요리 전문식당": "중식",
  "사천 요리 전문식당": "중식",
  "만두 전문점": "중식",
  "대만 레스토랑": "중식",
  "오코노미야끼 전문식당": "오코노미야키",
  "철판구이 전문식당": "오코노미야키",
  "해산물 요리 전문식당": "해산물",
  "해산물 돈부리 전문점": "해산물",
  "복어 요리 전문식당": "해산물",
  "튀김 전문식당": "튀김",
  "가이세키 레스토랑": "가이세키",
  "일본 음식점": "일식",
  "일식당 및 일정식집": "일식",
  "일본 지역 음식점": "일식",
  "한식당": "한식",
  "음식점": "기타",
  "다양한 메뉴를 선보이는 레스토랑": "기타",
  "테이크아웃 전문 레스토랑": "기타",
  "뷔페 식당": "기타",
  "아침식사 전문 식당": "기타",
  "비건 채식 레스토랑": "기타",
  "간이음식점": "기타",
  "어묵 전문식당": "기타",
  "국수 전문점": "기타",
  "고기 요리 전문점": "기타",
  "모던 인도 레스토랑": "기타"
};

function getRestaurantCategory(place: CommunityPlaceMarker): RestaurantCategory | null {
  const label = place.label?.trim();
  if (!label) {
    return null;
  }
  return RESTAURANT_CATEGORY_BY_LABEL[label] ?? null;
}

export interface RestaurantSidebarProps {
  searchStatus: string | null;
  hasSearchedPlaces: boolean;
  places: CommunityPlaceMarker[];
  fallbackQuery: string;
  activePlaceId: string | null;
  selectedDayNumber: number | null;
  availableDayNumbers: number[];
  onSearch: () => void;
  onSelectTargetDay: (dayNumber: number) => void;
  onFocusOnMap: (googlePlaceId: string) => void;
  onAddToDay: (place: CommunityPlaceMarker) => void;
}

export default function RestaurantSidebar({
  searchStatus,
  hasSearchedPlaces,
  places,
  fallbackQuery,
  activePlaceId,
  selectedDayNumber,
  availableDayNumbers,
  onSearch,
  onSelectTargetDay,
  onFocusOnMap,
  onAddToDay
}: RestaurantSidebarProps) {
  const [nameFilter, setNameFilter] = useState("");
  const [selectedCategories, setSelectedCategories] = useState<RestaurantCategory[]>([]);
  const [pendingCategories, setPendingCategories] = useState<RestaurantCategory[]>([]);
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [targetDropdownOpen, setTargetDropdownOpen] = useState(false);
  const selectedDayLabel = selectedDayNumber !== null ? `${selectedDayNumber}일차` : "일차 선택";
  const normalizedNameFilter = nameFilter.trim().toLocaleLowerCase();
  const selectedCategorySet = useMemo(() => new Set<RestaurantCategory>(selectedCategories), [selectedCategories]);
  const pendingCategorySet = useMemo(() => new Set<RestaurantCategory>(pendingCategories), [pendingCategories]);
  const restaurantVisualRegistry = useMemo<Record<string, PlaceRegistryItem>>(() => {
    const out: Record<string, PlaceRegistryItem> = {};
    for (const place of places) {
      out[place.google_place_id] = {
        query: place.display_name,
        display_name: place.display_name,
        place_id: place.google_place_id,
        lat: place.lat,
        lng: place.lng
      };
    }
    return out;
  }, [places]);
  const visiblePlaces = useMemo(() => {
    return places.filter((place) => {
      const matchesName = !normalizedNameFilter || place.display_name.toLocaleLowerCase().includes(normalizedNameFilter);
      const placeCategory = getRestaurantCategory(place);
      const matchesCategory = selectedCategorySet.size === 0 || (placeCategory !== null && selectedCategorySet.has(placeCategory));
      return matchesName && matchesCategory;
    });
  }, [places, normalizedNameFilter, selectedCategorySet]);
  const visiblePlaceNames = useMemo(() => visiblePlaces.map((place) => place.display_name), [visiblePlaces]);
  const { visualsByPlaceName: restaurantVisuals, isLoading: restaurantVisualsLoading } = usePlaceVisuals({
    placeNames: visiblePlaceNames,
    placeRegistry: restaurantVisualRegistry,
    fallbackQuery
  });
  const isRestaurantListLoading =
    hasSearchedPlaces &&
    (searchStatus === "식당 검색 중..." || (visiblePlaces.length > 0 && restaurantVisualsLoading));
  const visibleStatus =
    searchStatus && !isRestaurantListLoading && !searchStatus.includes("개의 식당을 표시했습니다") ? searchStatus : null;

  function getRestaurantVisual(place: CommunityPlaceMarker) {
    const visual = restaurantVisuals[place.display_name];
    return {
      rating: visual?.rating ?? null,
      userRatingsTotal: visual?.userRatingsTotal ?? null,
      thumbSrc: visual?.photoUrl ?? null
    };
  }

  function renderRestaurantMeta(rating: number | null, userRatingsTotal: number | null) {
    if (rating === null) {
      return <div className="restaurant-card-meta">평점/리뷰 정보 없음</div>;
    }

    return (
      <div className="restaurant-card-meta">
        <span className="restaurant-rating-star">★</span>
        <span className="restaurant-rating-value">{rating.toFixed(1)}</span>
        <span className="restaurant-rating-count">({(userRatingsTotal ?? 0).toLocaleString()})</span>
      </div>
    );
  }

  function openFilterPanel() {
    setPendingCategories(selectedCategories);
    setFilterPanelOpen(true);
  }

  function toggleFilterPanel() {
    if (filterPanelOpen) {
      setFilterPanelOpen(false);
      return;
    }
    openFilterPanel();
  }

  function togglePendingCategory(category: RestaurantCategory) {
    setPendingCategories((prev) =>
      prev.includes(category) ? prev.filter((item) => item !== category) : [...prev, category]
    );
  }

  function resetCategoryFilters() {
    setPendingCategories([]);
    setSelectedCategories([]);
  }

  function removeSelectedCategory(category: RestaurantCategory) {
    setSelectedCategories((prev) => prev.filter((item) => item !== category));
    setPendingCategories((prev) => prev.filter((item) => item !== category));
  }

  function applyCategoryFilters() {
    setSelectedCategories(pendingCategories);
    setFilterPanelOpen(false);
  }

  return (
    <section className="restaurant-panel" aria-label="식당 검색 패널">
      <h3 className="restaurant-panel-title">주변 식당</h3>
      <p className="restaurant-panel-guide">지도에 보이는 식당을 찾아 일정에 추가하세요.</p>

      <div className="restaurant-search-console">
        <label className="restaurant-search-field" aria-label="식당명 검색">
          <Search className="restaurant-search-field-icon" aria-hidden="true" />
          <input
            type="text"
            value={nameFilter}
            onChange={(event) => setNameFilter(event.target.value)}
            placeholder="식당명 검색"
          />
        </label>

        <button type="button" className="restaurant-map-load-button" onClick={onSearch}>
          <MapIcon className="restaurant-map-load-icon" aria-hidden="true" />
          <span>지도 내 식당 보기</span>
        </button>

        <button
          type="button"
          className={`restaurant-filter-toggle-button ${filterPanelOpen || selectedCategories.length > 0 ? "is-active" : ""}`}
          aria-label="식당 필터"
          aria-controls="restaurant-category-filter-panel"
          aria-expanded={filterPanelOpen}
          onClick={toggleFilterPanel}
        >
          <SlidersHorizontal className="restaurant-filter-toggle-icon" aria-hidden="true" />
          <span>필터</span>
        </button>

        <div className="restaurant-target-picker">
          <span>추가 대상</span>
          <button
            type="button"
            className="restaurant-target-select"
            aria-haspopup="listbox"
            aria-expanded={targetDropdownOpen}
            disabled={availableDayNumbers.length === 0}
            onClick={() => setTargetDropdownOpen((open) => !open)}
          >
            <strong>{selectedDayLabel}</strong>
            <ChevronDown className="restaurant-target-select-icon" aria-hidden="true" />
          </button>
          {targetDropdownOpen && availableDayNumbers.length > 0 ? (
            <div className="restaurant-target-menu" role="listbox" aria-label="추가 대상 일차">
              {availableDayNumbers.map((dayNumber) => (
                <button
                  key={dayNumber}
                  type="button"
                  className={`restaurant-target-option ${selectedDayNumber === dayNumber ? "is-selected" : ""}`}
                  role="option"
                  aria-selected={selectedDayNumber === dayNumber}
                  onClick={() => {
                    onSelectTargetDay(dayNumber);
                    setTargetDropdownOpen(false);
                  }}
                >
                  {dayNumber}일차
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {filterPanelOpen ? (
        <div id="restaurant-category-filter-panel" className="restaurant-category-filter-panel">
          <div className="restaurant-filter-panel-head">
            <h4>카테고리 필터</h4>
            <div className="restaurant-filter-panel-actions">
              <button type="button" className="restaurant-filter-panel-reset" onClick={resetCategoryFilters}>
                초기화
              </button>
              <button
                type="button"
                className="restaurant-filter-panel-close"
                aria-label="필터 닫기"
                onClick={() => setFilterPanelOpen(false)}
              >
                <X className="restaurant-filter-panel-close-icon" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="restaurant-filter-panel-meta">
            <span>음식점 카테고리 (다중 선택 가능)</span>
            <strong>선택된 항목 {pendingCategories.length}개</strong>
          </div>

          <div className="restaurant-category-grid">
            <button
              type="button"
              className={`restaurant-category-option ${pendingCategories.length === 0 ? "is-selected" : ""}`}
              aria-pressed={pendingCategories.length === 0}
              onClick={() => setPendingCategories([])}
            >
              전체
            </button>
            {RESTAURANT_CATEGORIES.map((category) => (
              <button
                key={category}
                type="button"
                className={`restaurant-category-option ${pendingCategorySet.has(category) ? "is-selected" : ""}`}
                aria-pressed={pendingCategorySet.has(category)}
                onClick={() => togglePendingCategory(category)}
              >
                {category}
              </button>
            ))}
          </div>

          <button type="button" className="restaurant-filter-apply-button" onClick={applyCategoryFilters}>
            적용하기
          </button>
        </div>
      ) : null}

      {selectedCategories.length > 0 ? (
        <div className="restaurant-filter-row" aria-label="선택된 식당 필터">
          {selectedCategories.map((category) => (
            <button
              key={category}
              type="button"
              className="restaurant-filter-chip"
              onClick={() => removeSelectedCategory(category)}
              aria-label={`${category} 필터 제거`}
            >
              <span>{category}</span>
              <X className="restaurant-filter-chip-icon" aria-hidden="true" />
            </button>
          ))}
          <button type="button" className="restaurant-filter-clear-button" onClick={resetCategoryFilters}>
            전체 초기화
          </button>
        </div>
      ) : null}

      <div className="restaurant-results-shell">
        <p className="restaurant-result-count">
          검색 결과 <strong>{visiblePlaces.length}개</strong>
        </p>

        {visibleStatus ? <p className="restaurant-search-status">{visibleStatus}</p> : null}

        {hasSearchedPlaces ? (
          isRestaurantListLoading ? (
            <p className="restaurant-loading" role="status" aria-live="polite">
              식당 불러오는 중...
            </p>
          ) : visiblePlaces.length > 0 ? (
            <ul className="restaurant-card-list">
              {visiblePlaces.map((place) => {
                const { rating, userRatingsTotal, thumbSrc } = getRestaurantVisual(place);

                return (
                  <li
                    key={place.google_place_id}
                    className={`restaurant-card ${activePlaceId === place.google_place_id ? "is-active" : ""}`}
                  >
                    <div className={`restaurant-card-body ${thumbSrc ? "" : "is-without-thumb"}`}>
                      {thumbSrc ? (
                        <img
                          className="restaurant-thumb"
                          src={thumbSrc}
                          alt={`${place.display_name} 썸네일`}
                          loading="lazy"
                        />
                      ) : null}
                      <div className="restaurant-card-main">
                        <h4>{place.display_name}</h4>
                        {renderRestaurantMeta(rating, userRatingsTotal)}
                        <p className="restaurant-card-type">{place.label?.trim()}</p>
                      </div>
                      <div className="restaurant-card-actions">
                        <button
                          type="button"
                          className="restaurant-map-button"
                          onClick={() => onFocusOnMap(place.google_place_id)}
                        >
                          <MapPin className="restaurant-card-action-icon" aria-hidden="true" />
                          <span>지도 보기</span>
                        </button>
                        <button
                          type="button"
                          className="restaurant-add-button"
                          disabled={selectedDayNumber === null}
                          onClick={() => onAddToDay(place)}
                        >
                          <Plus className="restaurant-card-action-icon" aria-hidden="true" />
                          <span>{selectedDayNumber !== null ? "추가" : "일차 선택"}</span>
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="restaurant-empty">조건에 맞는 식당이 없습니다.</p>
          )
        ) : (
          <p className="restaurant-empty">지도 내 식당 보기 버튼을 눌러 식당을 불러오세요.</p>
        )}
      </div>
    </section>
  );
}
