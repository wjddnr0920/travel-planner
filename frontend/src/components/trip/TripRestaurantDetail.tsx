import type { RefObject } from "react";
import { ArrowLeft, ChevronDown, Heart } from "lucide-react";

import PopupMenu, { type PopupMenuItem } from "./PopupMenu";
import { RestaurantDetailContent, useRestaurantDetail } from "../restaurants/RestaurantDetailPanel";
import { detailAsSaved } from "../../lib/savedRestaurants";
import type { SavedRestaurant } from "../../types";

interface TripRestaurantDetailProps {
  // 사이드바 스크롤을 맞출 때 일정 화면이 쓰는 자리
  anchorRef: RefObject<HTMLDivElement>;
  restaurantId: string;
  // 일정으로 돌아간다
  onBack: () => void;
  // 찜한 식당을 불러왔을 때만 [찜하기]를 둔다
  saved: { ids: ReadonlySet<string>; onToggle: (restaurantId: string) => void } | null;
  // [일차에 넣기]의 자리(찜한 식당과 같다). 만드는 중이라 고칠 수 없으면 null이고 버튼을 두지 않는다
  addChoices: ((restaurant: SavedRestaurant) => PopupMenuItem[][]) | null;
  disabled: boolean;
}

// 일정 지도에서 누른 식당의 정보(식당 둘러보기와 같은 내용, 후기 먼저). 일정 대신 사이드바에 열고 [일정으로 돌아가기]로 닫는다
export default function TripRestaurantDetail({
  anchorRef,
  restaurantId,
  onBack,
  saved,
  addChoices,
  disabled
}: TripRestaurantDetailProps) {
  const { load, reload } = useRestaurantDetail(restaurantId);
  const restaurant = load.status === "loaded" ? detailAsSaved(load.data) : null;
  const choices = restaurant && addChoices ? addChoices(restaurant) : [];

  return (
    <div className="trip-browse" ref={anchorRef}>
      <button type="button" className="restaurants-back trip-browse-back" onClick={onBack}>
        <ArrowLeft aria-hidden="true" />
        일정으로 돌아가기
      </button>
      <section className="trip-browse-detail" aria-label="식당 정보">
        <div className="trip-browse-detail-actions">
          {restaurant && choices.length > 0 ? (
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
          ) : null}
          {saved ? (
            <button
              type="button"
              className="trip-browse-detail-save"
              aria-pressed={saved.ids.has(restaurantId)}
              onClick={() => saved.onToggle(restaurantId)}
            >
              <Heart aria-hidden="true" />
              {saved.ids.has(restaurantId) ? "찜했어요" : "찜하기"}
            </button>
          ) : null}
        </div>
        <RestaurantDetailContent load={load} onReload={reload} compact />
      </section>
    </div>
  );
}
