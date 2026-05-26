import { useMemo, useState } from "react";
import { LocateFixed } from "lucide-react";

import { usePlaceVisuals } from "../hooks/usePlaceVisuals";
import type { CommunityPlaceMarker, PlaceRegistryItem } from "../types";

export interface RestaurantSidebarProps {
  searchStatus: string | null;
  hasSearchedPlaces: boolean;
  places: CommunityPlaceMarker[];
  fallbackQuery: string;
  activePlaceId: string | null;
  selectedDayNumber: number | null;
  onSearch: () => void;
  onChangeTargetDay: () => void;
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
  onSearch,
  onChangeTargetDay,
  onFocusOnMap,
  onAddToDay
}: RestaurantSidebarProps) {
  const [nameFilter, setNameFilter] = useState("");
  const selectedDayLabel = selectedDayNumber !== null ? `${selectedDayNumber}일차` : "일차를 선택하세요";
  const normalizedFilter = nameFilter.trim().toLocaleLowerCase();
  const filteredPlaces = useMemo(() => {
    if (!normalizedFilter) {
      return places;
    }
    return places.filter((place) => place.display_name.toLocaleLowerCase().includes(normalizedFilter));
  }, [places, normalizedFilter]);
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
  const visiblePlaceNames = useMemo(() => filteredPlaces.map((place) => place.display_name), [filteredPlaces]);
  const restaurantVisuals = usePlaceVisuals({
    placeNames: visiblePlaceNames,
    placeRegistry: restaurantVisualRegistry,
    fallbackQuery
  });
  const visibleStatus =
    searchStatus && !searchStatus.includes("개의 식당을 표시했습니다") ? searchStatus : null;

  function getRestaurantVisual(place: CommunityPlaceMarker, index: number) {
    const visual = restaurantVisuals[place.display_name];
    return {
      rating: visual?.rating ?? null,
      userRatingsTotal: visual?.userRatingsTotal ?? null,
      thumbSrc:
        visual?.photoUrl ??
        `https://picsum.photos/seed/${encodeURIComponent(`${fallbackQuery}-${place.google_place_id}-${index}`)}/420/270`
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
      <h3 className="restaurant-panel-title">식당 검색</h3>
      <p className="restaurant-panel-guide">지도 주변의 식당을 찾고 일정에 추가하세요.</p>

      <button type="button" className="restaurant-fetch-button" onClick={onSearch}>
        <LocateFixed className="restaurant-fetch-icon" aria-hidden="true" strokeWidth={2.5} />
        <span>현재 지도에서 식당 불러오기</span>
      </button>

      <div className="restaurant-results-shell">
        <div className="restaurant-results-head">
          <p className="restaurant-result-count">
            검색 결과 <strong>{filteredPlaces.length}개</strong>
          </p>
          <div className="restaurant-target-inline">
            <p className="restaurant-target-label">
              추가 대상: <strong>{selectedDayLabel}</strong>
            </p>
            <button type="button" className="restaurant-target-change" onClick={onChangeTargetDay}>
              변경
            </button>
          </div>
        </div>

        <label className="restaurant-name-filter" aria-label="결과 내 식당명 검색">
          <span className="restaurant-name-filter-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="2" />
              <path d="M16 16L21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <input
            type="text"
            value={nameFilter}
            onChange={(event) => setNameFilter(event.target.value)}
            placeholder="결과 내 식당명 검색"
          />
        </label>

        {visibleStatus ? <p className="restaurant-search-status">{visibleStatus}</p> : null}

        {hasSearchedPlaces ? (
          filteredPlaces.length > 0 ? (
            <ul className="restaurant-card-list">
              {filteredPlaces.map((place, index) => {
                const { rating, userRatingsTotal, thumbSrc } = getRestaurantVisual(place, index);

                return (
                  <li
                    key={place.google_place_id}
                    className={`restaurant-card ${activePlaceId === place.google_place_id ? "is-active" : ""}`}
                  >
                    <div className="restaurant-card-body">
                      <div className="restaurant-card-main">
                        <h4>{place.display_name}</h4>
                        {renderRestaurantMeta(rating, userRatingsTotal)}
                        <p>{place.type?.trim() ? place.type.trim() : "가게 종류 정보 없음"}</p>
                        <div className="restaurant-card-actions">
                          <button
                            type="button"
                            className="restaurant-map-button"
                            onClick={() => onFocusOnMap(place.google_place_id)}
                          >
                            지도에서 보기
                          </button>
                          <button
                            type="button"
                            className="restaurant-add-button"
                            disabled={selectedDayNumber === null}
                            onClick={() => onAddToDay(place)}
                          >
                            {selectedDayNumber !== null ? `${selectedDayNumber}일차에 추가` : "일차를 먼저 선택"}
                          </button>
                        </div>
                      </div>
                      <img
                        className="restaurant-thumb"
                        src={thumbSrc}
                        alt={`${place.display_name} 썸네일`}
                        loading="lazy"
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="restaurant-empty">조건에 맞는 식당이 없습니다.</p>
          )
        ) : (
          <p className="restaurant-empty">상단 버튼을 눌러 식당을 불러오세요.</p>
        )}
      </div>
    </section>
  );
}
