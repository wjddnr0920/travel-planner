import { Link } from "react-router-dom";

import { SORT_OPTIONS, type RestaurantSort } from "../../lib/restaurantBrowse";
import type { RegionRestaurant } from "../../types";
import RestaurantStats from "./RestaurantStats";

interface RestaurantListProps {
  // 목록 제목(예: "식당 213곳")
  title: string;
  // 정렬한 목록
  restaurants: RegionRestaurant[];
  sort: RestaurantSort;
  onSortChange: (sort: RestaurantSort) => void;
  // 식당 정보 주소
  detailPath: (restaurantId: string) => string;
  // 식당 정보를 열기 직전. 목록을 보던 위치를 기억할 때 쓴다
  onOpenDetail: () => void;
  // 식당 정보를 여는 동안 숨긴다. 다시 열 때 목록을 처음부터 그리지 않게 화면에서 빼지 않는다
  hidden: boolean;
}

// 지역 화면의 식당 목록: 정렬 버튼과 식당 카드. 카드를 누르면 식당 정보를 연다.
// 사진이 있는 식당은 카드 오른쪽에 사진을 두고(화면에 보이는 카드만 불러온다), 목록 위에 사진 출처를 붙인다
export default function RestaurantList({
  title,
  restaurants,
  sort,
  onSortChange,
  detailPath,
  onOpenDetail,
  hidden
}: RestaurantListProps) {
  return (
    <section className="restaurants-list" aria-labelledby="restaurants-list-title" hidden={hidden}>
      <div className="restaurants-list-head">
        <h2 id="restaurants-list-title">{title}</h2>
        <div className="restaurants-sort" role="group" aria-label="정렬">
          {SORT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className="restaurants-sort-button"
              aria-pressed={sort === option.value}
              onClick={() => onSortChange(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {restaurants.some((restaurant) => restaurant.photo_url) ? (
        <p className="photo-credit photo-credit--list">사진: Google Maps</p>
      ) : null}

      {restaurants.length === 0 ? (
        <p className="restaurants-status">맞는 식당이 없어요.</p>
      ) : (
        <ul className="restaurants-cards">
          {restaurants.map((restaurant) => (
            <li key={restaurant.restaurant_id}>
              <Link
                className={`restaurants-card ${restaurant.photo_url ? "has-photo" : ""}`.trim()}
                to={detailPath(restaurant.restaurant_id)}
                onClick={onOpenDetail}
              >
                <span className="restaurants-card-name">{restaurant.name}</span>
                <span className="restaurants-card-category">{restaurant.category}</span>
                <RestaurantStats
                  postCount={restaurant.post_count}
                  reviewCount={restaurant.review_count}
                  sentimentCounts={restaurant.sentiment_counts}
                />
                {restaurant.photo_url ? (
                  <span className="restaurants-card-photo">
                    <img src={restaurant.photo_url} alt="" loading="lazy" />
                  </span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
