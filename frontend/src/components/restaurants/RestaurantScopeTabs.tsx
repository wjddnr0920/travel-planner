import { RESTAURANT_SCOPES } from "../../lib/restaurantBrowse";
import type { RegionRestaurant } from "../../types";

interface RestaurantScopeTabsProps {
  // 지역 식당 전체(범위별 곳 수를 센다)
  restaurants: RegionRestaurant[];
  scope: string;
  onChange: (scope: string) => void;
}

// 큰 범위(식당, 이자카야·바, 카페·디저트) 탭(식당 둘러보기 지역 화면, 여행의 식당 둘러보기). 식당이 없는 범위는 누를 수 없다
export default function RestaurantScopeTabs({ restaurants, scope, onChange }: RestaurantScopeTabsProps) {
  return (
    <div className="restaurants-tabs" role="tablist" aria-label="식당 범위">
      {RESTAURANT_SCOPES.map((item) => {
        const count = restaurants.filter((restaurant) => restaurant.scope === item).length;
        return (
          <button
            key={item}
            type="button"
            role="tab"
            className="restaurants-tab"
            aria-selected={item === scope}
            disabled={count === 0}
            onClick={() => onChange(item)}
          >
            {item}
            <span className="restaurants-tab-count">{count}</span>
          </button>
        );
      })}
    </div>
  );
}
