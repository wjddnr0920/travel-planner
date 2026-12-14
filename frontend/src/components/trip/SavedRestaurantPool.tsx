import { Heart, Utensils } from "lucide-react";

import { savedFoodKind } from "../../lib/savedRestaurants";
import type { SavedRestaurant } from "../../types";
import MoveDayMenu from "./MoveDayMenu";
import { CollectedStop } from "./TripStops";

interface SavedRestaurantPoolProps {
  // 찜한 식당 중 아직 일정에 없는 곳(찜한 순서). 불러오기 전이거나 불러오지 못했으면 null
  restaurants: SavedRestaurant[] | null;
  // 찜한 식당을 불러오지 못하거나 찜을 풀지 못한 이유
  error: string | null;
  // 넣을 수 있는 날(이동만 하는 날 제외). 만드는 중이라 고칠 수 없으면 null이고 [일차에 넣기]를 두지 않는다
  addDays: number[] | null;
  disabled: boolean;
  onAdd: (restaurant: SavedRestaurant, day: number) => void;
  // 사진 위 하트를 누르면 찜을 푼다(만드는 중에도 풀 수 있다)
  onUnsave: (restaurant: SavedRestaurant) => void;
  onOpenBrowse: () => void;
}

// 장소 페이지 맨 위의 찜한 식당 칸(날짜와 상관없다). 식당 둘러보기에서 찜한 곳 중 아직 일정에 없는 곳을 모아 두고,
// 카드 안 [일차에 넣기]로 고른 날의 식당·카페 칸에 넣는다. 여기 두면 일정에는 들어가지 않는다.
// 사진 위 하트(둘러보기 카드와 같은 자리)를 누르면 찜을 풀어 칸에서 뺀다
export default function SavedRestaurantPool({
  restaurants,
  error,
  addDays,
  disabled,
  onAdd,
  onUnsave,
  onOpenBrowse
}: SavedRestaurantPoolProps) {
  // 넣을 날이 없으면(이동만 하는 날뿐) 고칠 수 없을 때처럼 [일차에 넣기]를 두지 않는다
  const addTargets = addDays !== null && addDays.length > 0 ? addDays : null;

  return (
    <section className="itinerary-section trip-saved-pool" aria-label="찜한 식당">
      <div className="trip-collected-head trip-collected-head--saved">
        <h4>
          <Heart aria-hidden="true" />
          찜한 식당
        </h4>
        <span className="trip-saved-pool-side">
          {restaurants ? <span className="trip-collected-count">{restaurants.length}곳</span> : null}
          <button type="button" className="trip-secondary-button trip-saved-pool-browse" onClick={onOpenBrowse}>
            <Utensils aria-hidden="true" />
            식당 둘러보기
          </button>
        </span>
      </div>
      {error ? <p className="trip-action-error">{error}</p> : null}
      {restaurants && restaurants.length === 0 ? (
        <p className="trip-collected-help">식당 둘러보기에서 하트로 찜하면 여기에 모여요.</p>
      ) : null}
      {restaurants && restaurants.length > 0 ? (
        <>
          <p className="trip-collected-help">
            식당 둘러보기에서 찜한 곳이 모여요. 여기 두면 일정에는 들어가지 않아요.
            {addTargets ? (
              <>
                <br />
                [일차에 넣기]로 고른 날의 식당·카페 칸에 넣을 수 있어요. 식당은 그날 끼니,{" "}
                <span className="trip-saved-pool-keep">카페·바는</span> 들를 곳이 돼요.
              </>
            ) : null}
          </p>
          <ul className="trip-collected-list">
            {restaurants.map((restaurant) => (
              <CollectedStop
                key={restaurant.restaurant_id}
                kind={savedFoodKind(restaurant)}
                title={restaurant.name}
                subtitle={restaurant.category}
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
                  addTargets ? (
                    <MoveDayMenu
                      action="add"
                      name={restaurant.name}
                      days={addTargets}
                      disabled={disabled}
                      onMove={(day) => onAdd(restaurant, day)}
                    />
                  ) : undefined
                }
              />
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
