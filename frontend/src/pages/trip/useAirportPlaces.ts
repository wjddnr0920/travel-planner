import { useEffect, useState } from "react";

import { listAirportDirectory } from "../../api";
import { toSelectedPlace } from "../../lib/selectedPlace";
import type { SelectedPlace } from "../../types";

// 우리 공항 목록(구글 장소 ID로 찾는다). 지도에서 고른 곳이 공항인지 아는 데 쓴다.
// 불러오기 전이거나 불러오지 못하면 비어 있어, 공항도 다른 곳처럼 일정에 담는 버튼으로 보인다
export function useAirportPlaces(): ReadonlyMap<string, SelectedPlace> {
  const [airports, setAirports] = useState<ReadonlyMap<string, SelectedPlace>>(new Map());

  useEffect(() => {
    const controller = new AbortController();
    listAirportDirectory(controller.signal).then(
      (rows) => {
        const places = rows.map((row) =>
          toSelectedPlace({
            placeName: row.airport_name,
            placeId: row.google_place_id ?? "",
            lat: row.lat ?? undefined,
            lng: row.lng ?? undefined,
            address: row.address ?? undefined
          })
        );
        setAirports(new Map(places.flatMap((place) => (place ? [[place.place_id, place] as const] : []))));
      },
      () => undefined
    );
    return () => controller.abort();
  }, []);

  return airports;
}
