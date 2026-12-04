import { useEffect, useRef, useState } from "react";

import { getGoogleMapsLoader } from "../../lib/googleMapsLoader";
import { createRouteMarkerIcon } from "../googlePlanMap/markerIcons";
import type { RegionRestaurant } from "../../types";

const MARKER_SIZE = 28;
const MARKER_SELECTED_SIZE = 40;
const MARKER_Z_INDEX = 6;
const MARKER_SELECTED_Z_INDEX = 30;
// 식당이 한 곳뿐일 때의 확대 정도
const SINGLE_RESTAURANT_ZOOM = 16;
// 식당들에 맞출 때 지도 가장자리에 두는 여백(px)
const FIT_PADDING = 48;
// 식당을 찍기 전 처음 보여 주는 곳(일본 가운데)
const INITIAL_CENTER = { lat: 36.2, lng: 138.25 };

interface RestaurantMapProps {
  // 지금 고른 탭·칩·검색에 맞는 식당
  restaurants: RegionRestaurant[];
  selectedId: string | null;
  onSelect: (restaurantId: string) => void;
}

// 식당 둘러보기 지도: 식당마다 식당 마커를 찍고, 고른 식당은 크게 찍는다. 마커를 누르면 그 식당을 고른다.
// 보여 줄 식당이 바뀌면 그 식당들이 모두 보이게 지도를 맞춘다
export default function RestaurantMap({ restaurants, selectedId, onSelect }: RestaurantMapProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const [error, setError] = useState<string | null>(null);
  const markersRef = useRef(new Map<string, google.maps.Marker>());
  // 마커를 다시 찍지 않아도 늘 최신 선택 함수를 부르게 한다
  const onSelectRef = useRef(onSelect);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
    if (!apiKey) {
      setError("VITE_GOOGLE_MAPS_API_KEY is missing.");
      return;
    }
    let disposed = false;
    getGoogleMapsLoader(apiKey)
      .load()
      .then(() => {
        if (disposed) {
          return;
        }
        setMap(
          new google.maps.Map(canvasRef.current!, {
            center: INITIAL_CENTER,
            zoom: 6,
            gestureHandling: "greedy",
            streetViewControl: false,
            mapTypeControl: false,
            fullscreenControl: true,
            zoomControl: true
          })
        );
      })
      .catch(() => {
        if (!disposed) {
          setError("지도를 불러오지 못했어요.");
        }
      });
    return () => {
      disposed = true;
    };
  }, []);

  // 보여 줄 식당이 바뀌면 마커를 다시 찍고 지도를 그 식당들에 맞춘다
  useEffect(() => {
    if (!map) {
      return;
    }
    const markers = markersRef.current;
    const icon = createRouteMarkerIcon("restaurant", MARKER_SIZE);
    const bounds = new google.maps.LatLngBounds();
    for (const restaurant of restaurants) {
      const position = { lat: restaurant.latitude, lng: restaurant.longitude };
      const marker = new google.maps.Marker({ map, position, title: restaurant.name, icon, zIndex: MARKER_Z_INDEX });
      marker.addListener("click", () => onSelectRef.current(restaurant.restaurant_id));
      markers.set(restaurant.restaurant_id, marker);
      bounds.extend(position);
    }
    if (restaurants.length === 1) {
      map.setCenter(bounds.getCenter());
      map.setZoom(SINGLE_RESTAURANT_ZOOM);
    } else if (restaurants.length > 1) {
      map.fitBounds(bounds, FIT_PADDING);
    }

    return () => {
      for (const marker of markers.values()) {
        google.maps.event.clearInstanceListeners(marker);
        marker.setMap(null);
      }
      markers.clear();
    };
  }, [map, restaurants]);

  // 고른 식당 마커만 크게 찍고, 화면 밖에 있으면 그 식당으로 지도를 옮긴다
  useEffect(() => {
    const marker = selectedId === null ? undefined : markersRef.current.get(selectedId);
    if (!map || !marker) {
      return;
    }
    marker.setIcon(createRouteMarkerIcon("restaurant", MARKER_SELECTED_SIZE));
    marker.setZIndex(MARKER_SELECTED_Z_INDEX);
    const position = marker.getPosition()!;
    if (!map.getBounds()?.contains(position)) {
      map.panTo(position);
    }

    return () => {
      marker.setIcon(createRouteMarkerIcon("restaurant", MARKER_SIZE));
      marker.setZIndex(MARKER_Z_INDEX);
    };
  }, [map, restaurants, selectedId]);

  return (
    <div className="restaurants-map">
      <div ref={canvasRef} className="restaurants-map-canvas" />
      {error ? (
        <p className="restaurants-map-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
