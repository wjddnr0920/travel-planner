import { useEffect, useRef, useState } from "react";
import { Heart } from "lucide-react";
import { Link } from "react-router-dom";

import { SORT_OPTIONS, type RestaurantSort } from "../../lib/restaurantBrowse";
import type { RegionRestaurant } from "../../types";
import RestaurantStats from "./RestaurantStats";

// 목록을 내릴 때 이만큼씩 이어서 그린다. 전국 식당 수천 곳을 한꺼번에 그리면 느리다
const CARD_STEP = 40;

interface RestaurantListProps {
  // 목록 제목(예: "식당 213곳", 이름으로 찾는 동안은 "찾은 식당 1곳")
  title: string;
  // 정렬한 목록
  restaurants: RegionRestaurant[];
  sort: RestaurantSort;
  onSortChange: (sort: RestaurantSort) => void;
  // 카드를 누르면 식당 정보를 연다. 지역 화면은 식당 정보 주소로 가는 링크(detailPath, 열기 직전 onOpenDetail로
  // 목록을 보던 위치를 기억한다), 여행의 식당 둘러보기는 패널 안에서 여는 단추(onOpen)다
  open: { detailPath: (restaurantId: string) => string; onOpenDetail: () => void } | { onOpen: (restaurantId: string) => void };
  // 식당 정보를 여는 동안 숨긴다. 다시 열 때 목록을 처음부터 그리지 않게 화면에서 빼지 않는다
  hidden: boolean;
  // 여행의 식당 둘러보기: 카드 사진 위 하트로 찜하고 해제한다. 사진이 없는 카드는 오른쪽 위에 둔다
  saved?: { ids: ReadonlySet<string>; onToggle: (restaurantId: string) => void };
  // 카드에 마우스를 올리거나 떼면 알린다(지도에 그 식당 이름을 띄운다). 카드를 눌러 식당 정보를 열면 뗀 것으로 본다
  onHover: (restaurantId: string | null) => void;
  // 종류 옆에 적는 곳(도시나 도도부현). 도도부현 하나만 볼 때는 주지 않는다
  placeOf?: (restaurant: RegionRestaurant) => string;
}

// 식당 목록(지역 화면, 여행의 식당 둘러보기): 정렬 버튼과 식당 카드. 카드를 누르면 식당 정보를 열고,
// 카드에 마우스를 올리면 지도에 그 식당 이름을 띄운다. 카드는 목록을 내리는 만큼 이어서 그린다.
// 사진이 있는 식당은 카드 오른쪽에 사진을 두고(화면에 보이는 카드만 불러온다), 목록 위에 사진 출처를 붙인다
export default function RestaurantList({
  title,
  restaurants,
  sort,
  onSortChange,
  open,
  hidden,
  saved,
  onHover,
  placeOf
}: RestaurantListProps) {
  // 지금 목록에서 그린 카드 수. 목록이 바뀌면(탭, 정렬, 지역 등) 처음부터 다시 그린다
  const [drawn, setDrawn] = useState({ restaurants, count: CARD_STEP });
  const count = drawn.restaurants === restaurants ? drawn.count : CARD_STEP;
  const moreRef = useRef<HTMLLIElement>(null);

  // 그린 카드의 끝에 다가가면 이어서 그린다. 다 그렸으면 끝 표시가 없다
  useEffect(() => {
    if (!moreRef.current) {
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setDrawn({ restaurants, count: count + CARD_STEP });
      }
    });
    observer.observe(moreRef.current);
    return () => observer.disconnect();
  }, [restaurants, count]);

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
          {restaurants.slice(0, count).map((restaurant) => {
            // 사진이 없는 카드에 하트를 두면 이름이 하트 밑으로 들어가지 않게 오른쪽을 비운다
            const className = ["restaurants-card", restaurant.photo_url ? "has-photo" : saved ? "has-save" : null]
              .filter(Boolean)
              .join(" ");
            const body = (
              <>
                <span className="restaurants-card-name">{restaurant.name}</span>
                <span className="restaurants-card-category">
                  {restaurant.category}
                  {placeOf ? ` · ${placeOf(restaurant)}` : null}
                </span>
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
              </>
            );
            return (
              <li
                key={restaurant.restaurant_id}
                onMouseEnter={() => onHover(restaurant.restaurant_id)}
                onMouseLeave={() => onHover(null)}
              >
                {"onOpen" in open ? (
                  <button
                    type="button"
                    className={className}
                    onClick={() => {
                      onHover(null);
                      open.onOpen(restaurant.restaurant_id);
                    }}
                  >
                    {body}
                  </button>
                ) : (
                  <Link
                    className={className}
                    to={open.detailPath(restaurant.restaurant_id)}
                    onClick={() => {
                      onHover(null);
                      open.onOpenDetail();
                    }}
                  >
                    {body}
                  </Link>
                )}
                {saved ? (
                  <button
                    type="button"
                    className={`restaurants-card-save ${restaurant.photo_url ? "" : "is-plain"}`.trim()}
                    aria-pressed={saved.ids.has(restaurant.restaurant_id)}
                    aria-label={`${restaurant.name} 찜하기`}
                    onClick={() => saved.onToggle(restaurant.restaurant_id)}
                  >
                    <Heart aria-hidden="true" />
                  </button>
                ) : null}
              </li>
            );
          })}
          {count < restaurants.length ? <li ref={moreRef} className="restaurants-cards-more" aria-hidden="true" /> : null}
        </ul>
      )}
    </section>
  );
}
