import { useEffect, useState } from "react";

import { listMapRestaurants } from "../api";
import type { MapRestaurant } from "../types";

// 일정 지도의 식당 보기에 쓰는 전국 식당. 처음 켤 때까지는 받지 않는다(idle)
export type MapRestaurantsLoad =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "loaded"; data: MapRestaurant[] }
  | { status: "failed"; message: string };

// 식당이 지도 범위(북·남·동·서 끝) 안에 있는지
export function isInMapArea(area: google.maps.LatLngBoundsLiteral, restaurant: MapRestaurant): boolean {
  return (
    restaurant.latitude <= area.north &&
    restaurant.latitude >= area.south &&
    restaurant.longitude <= area.east &&
    restaurant.longitude >= area.west
  );
}

// 식당 보기를 처음 켤 때 전국 식당을 한 번 받아 둔다. 껐다 켜도 다시 받지 않고, 받지 못했으면 다시 받기를 누를 때 다시 받는다
export function useMapRestaurants(enabled: boolean): { load: MapRestaurantsLoad; reload: () => void } {
  const [load, setLoad] = useState<MapRestaurantsLoad>({ status: "idle" });
  // 다시 받을 때마다 늘린다
  const [attempt, setAttempt] = useState(0);
  // 한 번 켜면 그 뒤로는 끄더라도 받아 둔 목록을 그대로 쓴다
  const requested = enabled || load.status !== "idle";

  useEffect(() => {
    if (!requested) {
      return;
    }
    const controller = new AbortController();
    setLoad({ status: "loading" });
    listMapRestaurants(controller.signal)
      .then(({ restaurants }) => setLoad({ status: "loaded", data: restaurants }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoad({ status: "failed", message: error instanceof Error ? error.message : "식당 목록을 불러오지 못했어요." });
      });
    return () => controller.abort();
  }, [requested, attempt]);

  return { load, reload: () => setAttempt((count) => count + 1) };
}
