import type { ReactNode } from "react";
import { Beer, Coffee, Utensils, type LucideIcon } from "lucide-react";

import ReloadButton from "../ReloadButton";
import CategoryChips from "../restaurants/CategoryChips";
import type { MapRestaurantsLoad } from "../../lib/mapRestaurants";
import { RESTAURANT_SCOPES } from "../../lib/restaurantBrowse";

// 범위 버튼의 그림
const SCOPE_ICONS: Record<string, LucideIcon> = {
  식당: Utensils,
  "이자카야·바": Beer,
  "카페·디저트": Coffee
};

interface MapRestaurantControlsProps {
  // 켠 범위(식당, 이자카야·바, 카페·디저트). 비어 있으면 식당 보기가 꺼져 있다
  scopes: string[];
  onScopesChange: (scopes: string[]) => void;
  // 전국 식당 목록을 받는 중인지, 받지 못했는지
  load: MapRestaurantsLoad;
  onReload: () => void;
  // 켠 범위의 음식 종류(많은 순)와 고른 종류. 고른 종류가 비어 있으면 전체
  categories: Array<{ category: string }>;
  selectedCategories: string[];
  onCategoriesChange: (categories: string[]) => void;
  // 범위 버튼 앞에 같은 줄로 두는 버튼([전체 일정])과, 그 줄 아래 종류 칩 칸보다 위에 두는 날 색 범례(전체 일정 보기에서만)
  leading: ReactNode;
  legend?: ReactNode;
}

// 일정 지도 왼쪽 위의 식당 보기: 범위 버튼을 켜면 그 범위의 식당을 보던 자리 그대로 지도에 겹쳐 보고, 아래 종류 칩으로 거른다.
// 칩에는 곳 수를 붙이지 않는다(지도에 보이는 곳과 숫자가 맞지 않아서)
export default function MapRestaurantControls({
  scopes,
  onScopesChange,
  load,
  onReload,
  categories,
  selectedCategories,
  onCategoriesChange,
  leading,
  legend
}: MapRestaurantControlsProps) {
  function toggle(scope: string) {
    onScopesChange(scopes.includes(scope) ? scopes.filter((item) => item !== scope) : [...scopes, scope]);
  }

  return (
    <div className="map-top-controls">
      <div className="map-control-row">
        {leading}
        <div className="map-restaurant-scopes" role="group" aria-label="지도에 식당 보기" data-tour="restaurants">
          {RESTAURANT_SCOPES.map((scope) => {
            const ScopeIcon = SCOPE_ICONS[scope];
            return (
              <button
                key={scope}
                type="button"
                className="map-restaurant-scope"
                aria-pressed={scopes.includes(scope)}
                onClick={() => toggle(scope)}
              >
                <ScopeIcon aria-hidden="true" />
                {scope}
              </button>
            );
          })}
        </div>
      </div>
      {legend}
      {scopes.length > 0 ? (
        <div className="map-restaurant-card">
          {load.status === "loaded" ? (
            <div className="trip-browse">
              {/* 켠 범위가 바뀌면 칩 줄을 접힌 처음 상태로 되돌린다 */}
              <CategoryChips
                key={RESTAURANT_SCOPES.filter((scope) => scopes.includes(scope)).join()}
                categories={categories}
                selected={selectedCategories}
                onChange={onCategoriesChange}
              />
            </div>
          ) : load.status === "failed" ? (
            <div className="restaurants-status" role="alert">
              <p>{load.message}</p>
              <ReloadButton onClick={onReload} />
            </div>
          ) : (
            <p className="restaurants-status" aria-busy="true">
              식당 목록을 불러오고 있어요.
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
