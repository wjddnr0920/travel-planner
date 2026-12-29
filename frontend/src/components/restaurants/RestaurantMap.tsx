import { useEffect, useRef, useState } from "react";
import {
  MarkerClusterer,
  SuperClusterViewportAlgorithm,
  type AlgorithmInput,
  type AlgorithmOutput
} from "@googlemaps/markerclusterer";
import { ListFilter } from "lucide-react";

import { getGoogleMapsLoader, MAP_KEY_MISSING_ERROR, MAP_LOAD_ERROR } from "../../lib/googleMapsLoader";
import { getVisibleBounds } from "../googlePlanMap/geometry";
import { attachHoverLabel, hideHoverLabel, showHoverLabel, showPointLabel } from "../googlePlanMap/markerHoverLabel";
import { createCategoryMarkerIcon } from "./categoryMarkerIcons";
import {
  CLUSTER_MAX_ZOOM,
  SELECTED_MARKER_SIZE,
  createClusterRenderer,
  restaurantMarkerSize
} from "./restaurantClusters";
import type { RegionRestaurant } from "../../types";

const MARKER_Z_INDEX = 6;
// 숫자 원은 식당 마커 위에, 목록에서 마우스를 올린 식당은 숫자 원 위에, 고른 식당은 그보다도 위에 둔다
const CLUSTER_Z_INDEX = 100;
const MARKER_HOVER_Z_INDEX = 5000;
const MARKER_SELECTED_Z_INDEX = 10000;
// 식당 정보를 열면 숫자 원이 풀리는 확대(CLUSTER_MAX_ZOOM)보다 크게 확대해 식당이 하나하나 보인다
const SELECTED_ZOOM = 15;
// 식당이 한 곳뿐일 때의 확대 정도
const SINGLE_RESTAURANT_ZOOM = 16;
// 식당들에 맞출 때 지도 가장자리에 두는 여백(px)
const FIT_PADDING = 48;
// 식당이 이만큼 이상이면 맞출 때 위도·경도마다 양 끝에서 이 비율만큼은 뺀다
const FIT_TRIM_MIN_COUNT = 20;
const FIT_TRIM_RATIO = 0.05;
// 식당을 찍기 전 처음 보여 주는 곳(일본 가운데)
const INITIAL_CENTER = { lat: 36.2, lng: 138.25 };

// 숫자 원은 곳 수가 많을수록 위에 둔다
const clusterRenderer = createClusterRenderer((count) => CLUSTER_Z_INDEX + count);

// 지도에 보이는 곳과 그 둘레의 식당만 묶어 그린다. 전국 식당 수천 곳을 모두 그리면 느리다.
// 라이브러리의 방식은 묶음이 지도에 붙기 전이거나 식당이 한 곳도 없으면 오류를 내서, 그때는 그릴 것이 없다고 답한다
class VisibleClusterAlgorithm extends SuperClusterViewportAlgorithm {
  calculate(input: AlgorithmInput): AlgorithmOutput {
    const isEmpty = input.markers.length === 0 && this.markers.length === 0;
    if (!input.mapCanvasProjection || isEmpty) {
      return { clusters: [], changed: false };
    }
    return super.calculate(input);
  }
}

// 식당 대부분이 드는 범위. 멀리 떨어진 몇 곳 때문에 지도가 너무 넓어지지 않게(도쿄의 섬 식당 등)
// 식당이 많으면 위도·경도마다 양 끝 일부는 뺀다
function mostRestaurantsBounds(restaurants: RegionRestaurant[]): google.maps.LatLngBounds {
  const trim = restaurants.length >= FIT_TRIM_MIN_COUNT ? Math.floor(restaurants.length * FIT_TRIM_RATIO) : 0;
  const latitudes = restaurants.map((restaurant) => restaurant.latitude).sort((a, b) => a - b);
  const longitudes = restaurants.map((restaurant) => restaurant.longitude).sort((a, b) => a - b);
  const last = restaurants.length - 1 - trim;
  return new google.maps.LatLngBounds(
    { lat: latitudes[trim], lng: longitudes[trim] },
    { lat: latitudes[last], lng: longitudes[last] }
  );
}

// 식당 대부분이 보이게 지도를 맞춘다. 한 곳뿐이면 그 식당을 가운데 두고 확대한다
function fitToRestaurants(map: google.maps.Map, restaurants: RegionRestaurant[], byPrefecture: boolean) {
  if (restaurants.length === 1) {
    map.setCenter({ lat: restaurants[0].latitude, lng: restaurants[0].longitude });
    map.setZoom(SINGLE_RESTAURANT_ZOOM);
    return;
  }
  if (!byPrefecture) {
    map.fitBounds(mostRestaurantsBounds(restaurants), FIT_PADDING);
    return;
  }
  const bounds = new google.maps.LatLngBounds();
  for (const prefecture of new Set(restaurants.map((restaurant) => restaurant.prefecture))) {
    bounds.union(mostRestaurantsBounds(restaurants.filter((restaurant) => restaurant.prefecture === prefecture)));
  }
  map.fitBounds(bounds, FIT_PADDING);
}

// 지도가 있는 자리(확대 정도와 가운데)
function placeOf(map: google.maps.Map): string {
  return `${map.getZoom()} ${map.getCenter()!.toUrlValue()}`;
}

interface RestaurantMapProps {
  // 지도에 찍는 식당(고른 탭·종류, 또는 이름으로 찾은 곳)
  restaurants: RegionRestaurant[];
  // 지도를 맞출 식당들. 이 목록이나 fitRound가 바뀌면 대부분이 보이게 맞추고, 그 밖에는 보던 자리에 둔다
  fitRestaurants: RegionRestaurant[];
  // 목록이 그대로여도 다시 맞추려면 늘린다
  fitRound: number;
  // 도도부현마다 범위를 잡아 합쳐 맞출지. 지방을 한꺼번에 잡으면 간토에서 도쿄만 보이는 것처럼 식당이 적은 곳이 빠진다
  fitByPrefecture: boolean;
  selectedId: string | null;
  // 목록에서 마우스를 올린 식당. 지도에 그 식당 이름을 띄운다
  hoveredId: string | null;
  onSelect: (restaurantId: string) => void;
  // 맞춘 자리에서 지도가 움직이면 알린다(사용자가 옮기거나 확대할 때, 고른 식당으로 옮겨 갈 때)
  onMove?: () => void;
  // 주는 동안 지도 위에 [지도에 보이는 식당만 보기]를 띄우고, 누르면 그때 지도에 보이는 범위를 알린다
  onShowVisible?: (area: google.maps.LatLngBoundsLiteral) => void;
}

// 식당 둘러보기 지도: 가까운 식당은 숫자 원으로 묶고, 확대하거나 숫자 원을 누르면 식당 마커로 풀린다.
// 식당 마커를 누르면 그 식당을 고른다. 식당을 고르면 그 식당을 크게 찍어 가운데 두고 동네가 보이게 확대한다.
// 목록에서 마우스를 올린 식당은 지도를 움직이지 않고 이름을 띄운다
export default function RestaurantMap({
  restaurants,
  fitRestaurants,
  fitRound,
  fitByPrefecture,
  selectedId,
  hoveredId,
  onSelect,
  onMove,
  onShowVisible
}: RestaurantMapProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const [error, setError] = useState<string | null>(null);
  const markersRef = useRef(new Map<string, google.maps.Marker>());
  const clustererRef = useRef<MarkerClusterer | null>(null);
  // 마커와 지도 리스너를 다시 달지 않아도 늘 최신 함수를 부르게 한다
  const handlersRef = useRef({ onSelect, onMove });
  // 확대 정도가 바뀌어 그림 크기를 다시 정할 때 고른 식당은 건너뛰려고 지금 고른 식당을 둔다
  const selectedIdRef = useRef(selectedId);
  // 식당들에 맞추느라 지도를 옮기는 중인지. 그 움직임은 알리지 않는다
  const fittingRef = useRef(false);
  // 지도를 처음 그려 한 번이라도 멈췄는지. 그 전에는 맞춘 자리를 바로 읽을 수 없다
  const settledRef = useRef(false);

  useEffect(() => {
    handlersRef.current = { onSelect, onMove };
  });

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

  useEffect(() => {
    if (!map) {
      return;
    }
    const move = () => {
      if (!fittingRef.current) {
        handlersRef.current.onMove?.();
      }
    };
    const listeners = [
      map.addListener("center_changed", move),
      map.addListener("zoom_changed", move),
      map.addListener("idle", () => {
        fittingRef.current = false;
        settledRef.current = true;
      })
    ];
    return () => listeners.forEach((listener) => listener.remove());
  }, [map]);

  useEffect(() => {
    // 식당 정보를 열었으면 맞추지 않는다. 막 만든 지도는 맞추기를 늦게 적용해, 고른 식당으로 확대한 것을 되돌린다
    const opened = fitRestaurants.some((restaurant) => restaurant.restaurant_id === selectedIdRef.current);
    if (!map || fitRestaurants.length === 0 || opened) {
      return;
    }
    const before = placeOf(map);
    fittingRef.current = true;
    fitToRestaurants(map, fitRestaurants, fitByPrefecture);
    // 이미 그 자리면 지도가 움직이지 않아 멈췄다는 알림(idle)도 오지 않는다
    if (settledRef.current && placeOf(map) === before) {
      fittingRef.current = false;
    }
  }, [map, fitRestaurants, fitRound, fitByPrefecture]);

  // 보여 줄 식당이 바뀌면 마커를 다시 묶는다
  useEffect(() => {
    if (!map) {
      return;
    }
    const markers = markersRef.current;
    let size = restaurantMarkerSize(map.getZoom()!);
    for (const restaurant of restaurants) {
      const marker = new google.maps.Marker({
        position: { lat: restaurant.latitude, lng: restaurant.longitude },
        title: restaurant.name,
        icon: createCategoryMarkerIcon(restaurant.category, size),
        zIndex: MARKER_Z_INDEX
      });
      marker.addListener("click", () => handlersRef.current.onSelect(restaurant.restaurant_id));
      attachHoverLabel(marker, map);
      markers.set(restaurant.restaurant_id, marker);
    }
    const clusterer = new MarkerClusterer({
      map,
      markers: [...markers.values()],
      algorithm: new VisibleClusterAlgorithm({ maxZoom: CLUSTER_MAX_ZOOM }),
      renderer: clusterRenderer
    });
    clustererRef.current = clusterer;
    // 확대 정도가 바뀌어 그림 크기 단계가 달라지면 고른 식당 말고는 모두 새 크기로 찍는다
    const zoomListener = map.addListener("zoom_changed", () => {
      const nextSize = restaurantMarkerSize(map.getZoom()!);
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
    marker.setIcon(createCategoryMarkerIcon(restaurant.category, SELECTED_MARKER_SIZE));
    marker.setZIndex(MARKER_SELECTED_Z_INDEX);
    // 아직 맞추는 중에 골랐어도, 여기서부터는 맞춘 자리를 떠난다
    fittingRef.current = false;
    map.panTo(marker.getPosition()!);
    if (map.getZoom()! < SELECTED_ZOOM) {
      map.setZoom(SELECTED_ZOOM);
    }

    return () => {
      marker.setIcon(createCategoryMarkerIcon(restaurant.category, restaurantMarkerSize(map.getZoom()!)));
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

  return (
    <div className="restaurants-map">
      <div ref={canvasRef} className="restaurants-map-canvas" />
      {onShowVisible ? (
        <button
          type="button"
          className="restaurants-map-here"
          // 왼쪽 패널 밑으로 들어간 폭은 보이지 않는다
          onClick={() => onShowVisible(getVisibleBounds(map!, -canvasRef.current!.offsetLeft))}
        >
          <ListFilter aria-hidden="true" />
          지도에 보이는 식당만 보기
        </button>
      ) : null}
      {error ? (
        <p className="restaurants-map-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
