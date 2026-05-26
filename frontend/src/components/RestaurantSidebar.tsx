import { useMemo, useState } from "react";
import { ChevronDown, Map as MapIcon, MapPin, Plus, Search } from "lucide-react";

import { usePlaceVisuals } from "../hooks/usePlaceVisuals";
import type { CommunityPlaceMarker, PlaceRegistryItem } from "../types";

const RESTAURANT_FILTERS = ["전체", "일식", "돈카츠", "카페"] as const;
const RESTAURANT_SORT_LABEL = "평점 높은순";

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
  const [activeFilter, setActiveFilter] = useState<(typeof RESTAURANT_FILTERS)[number]>("전체");
  const [targetDropdownOpen, setTargetDropdownOpen] = useState(false);
  const selectedDayLabel = selectedDayNumber !== null ? `${selectedDayNumber}일차` : "일차 선택";
  const normalizedNameFilter = nameFilter.trim().toLocaleLowerCase();
  const restaurantVisualRegistry = useMemo<Record<string, PlaceRegistryItem>>(() => {
    const out: Record<string, PlaceRegistryItem> = {};
    for (const place of places) {
      out[place.google_place_id] = {
        query: place.display_name,
        display_name: place.display_name,
        place_id: place.google_place_id,
        lat: place.lat,
        lng: place.lng,
        type: place.type ?? undefined
      };
    }
    return out;
  }, [places]);
  const visiblePlaces = useMemo(() => {
    if (!normalizedNameFilter) {
      return places;
    }
    return places.filter((place) => place.display_name.toLocaleLowerCase().includes(normalizedNameFilter));
  }, [places, normalizedNameFilter]);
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

      <div className="restaurant-filter-row" aria-label="식당 필터">
        {RESTAURANT_FILTERS.map((filter) => (
          <button
            key={filter}
            type="button"
            className={`restaurant-filter-chip ${activeFilter === filter ? "is-active" : ""}`}
            onClick={() => setActiveFilter(filter)}
          >
            {filter}
          </button>
        ))}
        <button type="button" className="restaurant-sort-button">
          <span>{RESTAURANT_SORT_LABEL}</span>
          <ChevronDown className="restaurant-sort-icon" aria-hidden="true" />
        </button>
      </div>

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
                        <p className="restaurant-card-type">
                          {place.type?.trim() ? place.type.trim() : "가게 종류 정보 없음"}
                        </p>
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
