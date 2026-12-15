import { useEffect, useRef, useState } from "react";
import { MarkerClusterer, SuperClusterAlgorithm, type Cluster, type ClusterStats } from "@googlemaps/markerclusterer";

import { getGoogleMapsLoader, MAP_KEY_MISSING_ERROR, MAP_LOAD_ERROR } from "../../lib/googleMapsLoader";
import { attachHoverLabel, hideHoverLabel, showHoverLabel, showPointLabel } from "../googlePlanMap/markerHoverLabel";
import { createCategoryMarkerIcon } from "./categoryMarkerIcons";
import type { RegionRestaurant } from "../../types";

// 고른 식당의 음식 그림 크기(px). 고르지 않은 식당은 markerSize로 확대 정도에 따라 정한다
const MARKER_SELECTED_SIZE = 52;
const MARKER_Z_INDEX = 6;
// 숫자 원은 식당 마커 위에, 목록에서 마우스를 올린 식당은 숫자 원 위에, 고른 식당은 그보다도 위에 둔다
const CLUSTER_Z_INDEX = 100;
const MARKER_HOVER_Z_INDEX = 5000;
const MARKER_SELECTED_Z_INDEX = 10000;
// 이 확대 정도까지만 가까운 식당을 숫자 원으로 묶는다. 식당 정보를 열면 이보다 크게 확대해 식당이 하나하나 보인다
const CLUSTER_MAX_ZOOM = 14;
const SELECTED_ZOOM = 15;
// 숫자 원 색(주황)
const CLUSTER_COLOR = "#F97316";
const CLUSTER_HALO_COLOR = "rgba(249, 115, 22, 0.25)";
// 식당이 한 곳뿐일 때의 확대 정도
const SINGLE_RESTAURANT_ZOOM = 16;
// 식당들에 맞출 때 지도 가장자리에 두는 여백(px)
const FIT_PADDING = 48;
// 식당이 이만큼 이상이면 맞출 때 위도·경도마다 양 끝에서 이 비율만큼은 뺀다
const FIT_TRIM_MIN_COUNT = 20;
const FIT_TRIM_RATIO = 0.05;
// 식당을 찍기 전 처음 보여 주는 곳(일본 가운데)
const INITIAL_CENTER = { lat: 36.2, lng: 138.25 };

// 식당 자리에 찍는 음식 그림 크기(px). 그림은 숫자 원이 풀리는 확대 15부터 보이는데,
// 넓게 볼수록 작게 찍어 번화가에서 그림이 덜 겹치게 한다
function markerSize(zoom: number): number {
  if (zoom < 16) {
    return 32;
  }
  if (zoom < 17) {
    return 36;
  }
  return 40;
}

const clusterIcons = new Map<number, google.maps.Icon>();

// 숫자 원 아이콘. 많은 마커는 SVG보다 PNG가 빨리 그려져 캔버스로 그린 PNG를 쓴다(화면 배율 2배로 그려 선명하게)
function createClusterIcon(size: number): google.maps.Icon {
  if (!clusterIcons.has(size)) {
    const canvas = document.createElement("canvas");
    canvas.width = size * 2;
    canvas.height = size * 2;
    const context = canvas.getContext("2d")!;
    context.beginPath();
    context.arc(size, size, size, 0, Math.PI * 2);
    context.fillStyle = CLUSTER_HALO_COLOR;
    context.fill();
    context.beginPath();
    context.arc(size, size, size - 9, 0, Math.PI * 2);
    context.fillStyle = CLUSTER_COLOR;
    context.fill();
    context.lineWidth = 4;
    context.strokeStyle = "#ffffff";
    context.stroke();
    clusterIcons.set(size, {
      url: canvas.toDataURL("image/png"),
      scaledSize: new google.maps.Size(size, size),
      anchor: new google.maps.Point(size / 2, size / 2),
      labelOrigin: new google.maps.Point(size / 2, size / 2)
    });
  }
  return clusterIcons.get(size)!;
}

// 가까운 식당 묶음: 곳 수가 많을수록 큰 원. 마우스를 올리면 "식당 n곳" 이름표를 띄운다
const clusterRenderer = {
  render: ({ count, position }: Cluster, _stats: ClusterStats, map: google.maps.Map) => {
    const marker = new google.maps.Marker({
      position,
      icon: createClusterIcon(count < 10 ? 36 : count < 50 ? 44 : 52),
      label: { text: String(count), color: "#ffffff", fontSize: "13px", fontWeight: "800" },
      title: `식당 ${count}곳`,
      zIndex: CLUSTER_Z_INDEX + count
    });
    attachHoverLabel(marker, map);
    return marker;
  }
};

// 식당 대부분이 보이게 지도를 맞춘다. 멀리 떨어진 몇 곳 때문에 지도가 너무 넓어지지 않게(도쿄의 섬 식당 등)
// 식당이 많으면 위도·경도마다 양 끝 일부는 빼고 맞춘다. 한 곳뿐이면 그 식당을 가운데 두고 확대한다
function fitToRestaurants(map: google.maps.Map, restaurants: RegionRestaurant[]) {
  if (restaurants.length === 1) {
    map.setCenter({ lat: restaurants[0].latitude, lng: restaurants[0].longitude });
    map.setZoom(SINGLE_RESTAURANT_ZOOM);
    return;
  }
  if (restaurants.length > 1) {
    const trim = restaurants.length >= FIT_TRIM_MIN_COUNT ? Math.floor(restaurants.length * FIT_TRIM_RATIO) : 0;
    const latitudes = restaurants.map((restaurant) => restaurant.latitude).sort((a, b) => a - b);
    const longitudes = restaurants.map((restaurant) => restaurant.longitude).sort((a, b) => a - b);
    const last = restaurants.length - 1 - trim;
    map.fitBounds(
      new google.maps.LatLngBounds(
        { lat: latitudes[trim], lng: longitudes[trim] },
        { lat: latitudes[last], lng: longitudes[last] }
      ),
      FIT_PADDING
    );
  }
}

interface RestaurantMapProps {
  // 지금 목록에 보이는 식당(고른 탭·종류, 또는 이름으로 찾은 곳)
  restaurants: RegionRestaurant[];
  selectedId: string | null;
  // 목록에서 마우스를 올린 식당. 지도에 그 식당 이름을 띄운다
  hoveredId: string | null;
  onSelect: (restaurantId: string) => void;
}

// 식당 둘러보기 지도: 가까운 식당은 숫자 원으로 묶고, 확대하거나 숫자 원을 누르면 식당 마커로 풀린다.
// 식당 마커를 누르면 그 식당을 고른다. 보여 줄 식당이 바뀌거나 목록으로 돌아오면 식당 대부분이 보이게 맞추고,
// 식당을 고르면 그 식당을 크게 찍어 가운데 두고 동네가 보이게 확대한다. 목록에서 마우스를 올린 식당은 지도를 움직이지 않고 이름을 띄운다
export default function RestaurantMap({ restaurants, selectedId, hoveredId, onSelect }: RestaurantMapProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const [error, setError] = useState<string | null>(null);
  const markersRef = useRef(new Map<string, google.maps.Marker>());
  const clustererRef = useRef<MarkerClusterer | null>(null);
  // 마커를 다시 찍지 않아도 늘 최신 선택 함수를 부르게 한다
  const onSelectRef = useRef(onSelect);
  // 목록으로 돌아온 때(고른 식당이 없어진 때)를 알아보려고 직전에 고른 식당을 둔다
  const previousSelectedRef = useRef(selectedId);
  // 확대 정도가 바뀌어 그림 크기를 다시 정할 때 고른 식당은 건너뛰려고 지금 고른 식당을 둔다
  const selectedIdRef = useRef(selectedId);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
    if (!apiKey) {
      setError(MAP_KEY_MISSING_ERROR);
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
          setError(MAP_LOAD_ERROR);
        }
      });
    return () => {
      disposed = true;
    };
  }, []);

  // 보여 줄 식당이 바뀌면 마커를 다시 묶고 지도를 그 식당들에 맞춘다
  useEffect(() => {
    if (!map) {
      return;
    }
    const markers = markersRef.current;
    let size = markerSize(map.getZoom()!);
    for (const restaurant of restaurants) {
      const marker = new google.maps.Marker({
        position: { lat: restaurant.latitude, lng: restaurant.longitude },
        title: restaurant.name,
        icon: createCategoryMarkerIcon(restaurant.category, size),
        zIndex: MARKER_Z_INDEX
      });
      marker.addListener("click", () => onSelectRef.current(restaurant.restaurant_id));
      attachHoverLabel(marker, map);
      markers.set(restaurant.restaurant_id, marker);
    }
    const clusterer = new MarkerClusterer({
      map,
      markers: [...markers.values()],
      algorithm: new SuperClusterAlgorithm({ maxZoom: CLUSTER_MAX_ZOOM }),
      renderer: clusterRenderer
    });
    clustererRef.current = clusterer;
    // 확대 정도가 바뀌어 그림 크기 단계가 달라지면 고른 식당 말고는 모두 새 크기로 찍는다
    const zoomListener = map.addListener("zoom_changed", () => {
      const nextSize = markerSize(map.getZoom()!);
      if (nextSize === size) {
        return;
      }
      size = nextSize;
      for (const restaurant of restaurants) {
        if (restaurant.restaurant_id !== selectedIdRef.current) {
          markers.get(restaurant.restaurant_id)!.setIcon(createCategoryMarkerIcon(restaurant.category, size));
        }
      }
    });
    fitToRestaurants(map, restaurants);

    return () => {
      zoomListener.remove();
      hideHoverLabel(map);
      clusterer.setMap(null);
      clustererRef.current = null;
      for (const marker of markers.values()) {
        google.maps.event.clearInstanceListeners(marker);
        marker.setMap(null);
      }
      markers.clear();
    };
  }, [map, restaurants]);

  // 고른 식당은 묶음에서 빼서 늘 크게 찍고, 그 식당을 가운데 두고 동네가 보이게 확대한다
  useEffect(() => {
    const restaurant = restaurants.find((item) => item.restaurant_id === selectedId);
    const marker = restaurant && markersRef.current.get(restaurant.restaurant_id);
    const clusterer = clustererRef.current;
    if (!map || !restaurant || !marker || !clusterer) {
      return;
    }
    clusterer.removeMarker(marker);
    marker.setMap(map);
    marker.setIcon(createCategoryMarkerIcon(restaurant.category, MARKER_SELECTED_SIZE));
    marker.setZIndex(MARKER_SELECTED_Z_INDEX);
    map.panTo(marker.getPosition()!);
    if (map.getZoom()! < SELECTED_ZOOM) {
      map.setZoom(SELECTED_ZOOM);
    }

    return () => {
      marker.setIcon(createCategoryMarkerIcon(restaurant.category, markerSize(map.getZoom()!)));
      marker.setZIndex(MARKER_Z_INDEX);
      // 보여 줄 식당이 바뀌어 묶음을 새로 만드는 중이면 옛 묶음에 돌려놓지 않는다
      if (clustererRef.current === clusterer) {
        marker.setMap(null);
        clusterer.addMarker(marker);
      }
    };
  }, [map, restaurants, selectedId]);

  // 목록에서 마우스를 올린 식당 이름을 띄운다. 핀이 따로 보이면 그 핀을 숫자 원 위로 올려 핀 위에 띄우고,
  // 숫자 원으로 묶였으면 그림 없이 꼬리 달린 이름표로 식당 자리를 가리킨다
  useEffect(() => {
    const restaurant = restaurants.find((item) => item.restaurant_id === hoveredId);
    const marker = restaurant && markersRef.current.get(restaurant.restaurant_id);
    if (!map || !restaurant || !marker) {
      return;
    }
    if (marker.getMap() === map) {
      marker.setZIndex(MARKER_HOVER_Z_INDEX);
      showHoverLabel(map, marker);
      return () => {
        marker.setZIndex(MARKER_Z_INDEX);
        hideHoverLabel(map);
      };
    }
    showPointLabel(map, { lat: restaurant.latitude, lng: restaurant.longitude }, restaurant.name);
    return () => hideHoverLabel(map);
  }, [map, restaurants, hoveredId]);

  // 목록으로 돌아오면 보여 줄 식당 대부분이 보이게 다시 맞춘다
  useEffect(() => {
    const previous = previousSelectedRef.current;
    previousSelectedRef.current = selectedId;
    if (map && previous !== null && selectedId === null) {
      fitToRestaurants(map, restaurants);
    }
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
