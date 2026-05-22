import type { CommunityPlaceMarker } from "../types";

export interface RestaurantSidebarProps {
  keyword: string;
  searchStatus: string | null;
  hasSearchedPlaces: boolean;
  places: CommunityPlaceMarker[];
  activePlaceId: string | null;
  selectedDayNumber: number | null;
  onKeywordChange: (value: string) => void;
  onSearch: () => void;
  onChangeTargetDay: () => void;
  onFocusOnMap: (googlePlaceId: string) => void;
  onAddToDay: (place: CommunityPlaceMarker) => void;
}

export default function RestaurantSidebar({
  keyword,
  searchStatus,
  hasSearchedPlaces,
  places,
  activePlaceId,
  selectedDayNumber,
  onKeywordChange,
  onSearch,
  onChangeTargetDay,
  onFocusOnMap,
  onAddToDay
}: RestaurantSidebarProps) {
  return (
    <section className="restaurant-panel" aria-label="식당 검색 패널">
      <h3 className="restaurant-panel-title">식당 검색</h3>
      <p className="restaurant-panel-guide">지도 주변의 식당을 찾고 일정에 추가하세요.</p>
      <div className="restaurant-search-row">
        <label className="restaurant-search-input-wrap">
          <span className="restaurant-search-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none">
              <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="2" />
              <path d="M16 16L21 21" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <input
            type="text"
            value={keyword}
            onChange={(event) => onKeywordChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onSearch();
              }
            }}
            placeholder="식당명, 음식 종류 검색"
          />
        </label>
        <button type="button" className="restaurant-search-trigger" onClick={onSearch}>
          검색
        </button>
      </div>
      <div className="restaurant-target-row">
        <div className="restaurant-target-card">
          <p>추가 대상</p>
          <strong>{selectedDayNumber !== null ? `${selectedDayNumber}일차` : "일차를 먼저 선택하세요"}</strong>
        </div>
        <button type="button" className="restaurant-target-change" onClick={onChangeTargetDay}>
          변경
        </button>
      </div>
      {searchStatus ? <p className="restaurant-search-status">{searchStatus}</p> : null}
      <p className="restaurant-result-count">검색 결과 {places.length}개</p>
      {hasSearchedPlaces ? (
        places.length > 0 ? (
          <ul className="restaurant-card-list">
            {places.map((place) => (
              <li key={place.google_place_id} className={`restaurant-card ${activePlaceId === place.google_place_id ? "is-active" : ""}`}>
                <div className="restaurant-card-main">
                  <h4>{place.display_name}</h4>
                  <p>{place.type?.trim() ? place.type.trim() : "태그 없음"}</p>
                </div>
                <div className="restaurant-card-actions">
                  <button type="button" className="restaurant-map-button" onClick={() => onFocusOnMap(place.google_place_id)}>
                    지도에서 보기
                  </button>
                  <button
                    type="button"
                    className="restaurant-add-button"
                    disabled={selectedDayNumber === null}
                    onClick={() => onAddToDay(place)}
                  >
                    {selectedDayNumber !== null ? `${selectedDayNumber}일차에 추가` : "일차 선택 필요"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="restaurant-empty">검색어에 맞는 식당이 없습니다.</p>
        )
      ) : (
        <p className="restaurant-empty">검색 버튼을 눌러 식당을 불러오세요.</p>
      )}
    </section>
  );
}
