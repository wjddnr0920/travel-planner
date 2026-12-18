import { useState } from "react";
import { ChevronDown, Heart, Utensils } from "lucide-react";

import { savedFoodKind } from "../../lib/savedRestaurants";
import type { SavedRestaurant } from "../../types";
import PopupMenu, { type PopupMenuItem } from "./PopupMenu";
import { TripActionError } from "./TripReviewBar";
import { CollectedStop } from "./TripStops";

interface SavedRestaurantPoolProps {
  // 찜한 식당(찜한 순서). 불러오기 전이거나 불러오지 못했으면 null
  restaurants: SavedRestaurant[] | null;
  // 찜한 식당이 들어 있는 일차. 아직 일정에 넣지 않았으면 null
  placedDay: (restaurant: SavedRestaurant) => number | null;
  // 찜한 식당을 불러오지 못하거나 찜을 풀지 못한 이유
  error: string | null;
  // 찜한 식당을 불러오지 못했으면 다시 불러온다
  onReload?: () => void;
  // 넣을 수 있는 자리(날마다 한 묶음). 만드는 중이라 고칠 수 없으면 null이고 [일차에 넣기]를 두지 않는다
  addChoices: ((restaurant: SavedRestaurant) => PopupMenuItem[][]) | null;
  disabled: boolean;
  // 사진 위 하트를 누르면 찜을 푼다(만드는 중에도 풀 수 있다). 일정에 넣은 식당은 그대로다
  onUnsave: (restaurant: SavedRestaurant) => void;
  onOpenBrowse: () => void;
}

// 일정 맨 위의 찜한 식당 한 줄(날짜와 상관없다). 누르면 펼쳐져 식당 둘러보기에서 찜한 곳이 카드로 나온다.
// 아직 넣지 않은 곳은 [일차에 넣기]에서 날과 끼니를 골라 넣고, 넣은 곳은 이름 옆에 들어 있는 날을 보여 준다.
// 사진 위 하트(둘러보기 카드와 같은 자리)를 누르면 찜을 풀어 뺀다
export default function SavedRestaurantPool({
  restaurants,
  placedDay,
  error,
  onReload,
  addChoices,
  disabled,
  onUnsave,
  onOpenBrowse
}: SavedRestaurantPoolProps) {
  const [open, setOpen] = useState(false);
  const hasRestaurants = restaurants !== null && restaurants.length > 0;

  return (
    <section className="itinerary-section trip-saved-pool" aria-label="찜한 식당">
      <div className="trip-collected-head trip-collected-head--saved">
        <h4>
          <Heart aria-hidden="true" />
          찜한 식당
          {restaurants ? (
            hasRestaurants ? (
              <button
                type="button"
                className="trip-saved-pool-toggle"
                aria-expanded={open}
                aria-label={`찜한 식당 ${restaurants.length}곳 ${open ? "접기" : "펼치기"}`}
                onClick={() => setOpen(!open)}
              >
                {restaurants.length}곳
                <ChevronDown aria-hidden="true" strokeWidth={2.4} />
              </button>
            ) : (
              <span className="trip-saved-pool-count">0곳</span>
            )
          ) : null}
        </h4>
        <button type="button" className="trip-secondary-button trip-saved-pool-browse" onClick={onOpenBrowse}>
          <Utensils aria-hidden="true" />
          식당 둘러보기
        </button>
      </div>
      {error ? <TripActionError message={error} onReload={onReload} /> : null}
      {hasRestaurants && open ? (
        <ul className="trip-collected-list">
          {restaurants.map((restaurant) => {
            // 넣은 곳은 [일차에 넣기]를 두지 않는다. 같은 장소는 여행에 한 번만 넣고, 옮기기는 일정의 카드에서 한다
            const day = placedDay(restaurant);
            const choices = day === null ? (addChoices?.(restaurant) ?? []) : [];
            return (
              <CollectedStop
                key={restaurant.restaurant_id}
                kind={savedFoodKind(restaurant)}
                title={restaurant.name}
                subtitle={restaurant.category}
                badge={day !== null ? `${day}일차에 있음` : undefined}
                photo={restaurant.photo}
                photoCorner={
                  <button
                    type="button"
                    className="trip-saved-pool-unsave"
                    aria-label={`${restaurant.name} 찜 풀기`}
                    onClick={() => onUnsave(restaurant)}
                  >
                    <Heart aria-hidden="true" />
                  </button>
                }
                footer={
                  choices.length > 0 ? (
                    <PopupMenu
                      className="trip-place-move trip-move-day"
                      buttonLabel={`${restaurant.name} 일차에 넣기`}
                      menuLabel={`${restaurant.name} 넣을 자리`}
                      disabled={disabled}
                      groups={choices}
                    >
                      일차에 넣기
                      <ChevronDown aria-hidden="true" strokeWidth={2.5} />
                    </PopupMenu>
                  ) : undefined
                }
              />
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
