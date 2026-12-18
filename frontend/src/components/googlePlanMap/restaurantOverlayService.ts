import { MarkerClusterer, SuperClusterViewportAlgorithm } from "@googlemaps/markerclusterer";

import { createCategoryMarkerIcon } from "../restaurants/categoryMarkerIcons";
import {
  CLUSTER_MAX_ZOOM,
  SELECTED_MARKER_SIZE,
  createClusterRenderer,
  restaurantMarkerSize
} from "../restaurants/restaurantClusters";
import { attachHoverLabel, hideHoverLabel } from "./markerHoverLabel";
import type { ItineraryFoodBadge, MapRestaurantPoint } from "./types";

// 일정 핀(z 12부터)이 늘 위에 오게 겹쳐 찍는 식당 그림과 숫자 원은 그보다 아래에 둔다
const OVERLAY_MARKER_Z_INDEX = 6;
const OVERLAY_CLUSTER_Z_INDEX = 8;
// 누른 식당은 크게 찍어 맨 위에 둔다
const OVERLAY_SELECTED_Z_INDEX = 10000;

const clusterRenderer = createClusterRenderer(() => OVERLAY_CLUSTER_Z_INDEX);

interface CreateRestaurantOverlayServiceParams {
  map: google.maps.Map;
  onSelect: (restaurantId: string) => void;
}

interface RestaurantOverlayService {
  render: (restaurants: MapRestaurantPoint[]) => void;
  select: (restaurantId: string | null) => void;
  badge: (badges: ItineraryFoodBadge[]) => void;
  dispose: () => void;
}

interface OverlayMarker {
  marker: google.maps.Marker;
  category: string;
}

// 그날 일정의 식당 자리에 붙이는 표시: 음식 그림 아래에 주황 테두리 원을 깔고(마커보다 아래 칸) 그림 밑에 이름표를 띄운다(마커보다 위 칸).
// 지도 객체가 생긴 뒤에야 OverlayView를 이을 수 있어 함수 안에서 만든다
function createBadgeLayer(map: google.maps.Map) {
  class BadgeLayer extends google.maps.OverlayView {
    private readonly badges: ItineraryFoodBadge[];
    private nodes: Array<{ badge: ItineraryFoodBadge; ring: HTMLDivElement; tag: HTMLDivElement }> = [];

    constructor(badges: ItineraryFoodBadge[]) {
      super();
      this.badges = badges;
    }

    onAdd() {
      const panes = this.getPanes()!;
      this.nodes = this.badges.map((badge) => {
        const ring = document.createElement("div");
        ring.className = "map-food-badge-ring";
        const tag = document.createElement("div");
        tag.className = "map-food-badge-tag";
        tag.textContent = badge.label;
        panes.overlayLayer.appendChild(ring);
        panes.overlayMouseTarget.appendChild(tag);
        return { badge, ring, tag };
      });
    }

    draw() {
      const projection = this.getProjection();
      for (const { badge, ring, tag } of this.nodes) {
        const point = projection.fromLatLngToDivPixel(new google.maps.LatLng(badge.lat, badge.lng))!;
        for (const node of [ring, tag]) {
          node.style.left = `${point.x}px`;
          node.style.top = `${point.y}px`;
        }
      }
    }

    onRemove() {
      for (const { ring, tag } of this.nodes) {
        ring.remove();
        tag.remove();
      }
      this.nodes = [];
    }
  }

  let layer: BadgeLayer | null = null;
  return (badges: ItineraryFoodBadge[]) => {
    layer?.setMap(null);
    layer = null;
    if (badges.length > 0) {
      layer = new BadgeLayer(badges);
      layer.setMap(map);
    }
  };
}

// 일정 지도의 식당 보기: 켠 범위·종류의 식당을 보던 자리 그대로 겹쳐 찍는다. 식당 둘러보기 지도처럼 가까운 식당은 숫자 원으로 묶고
// 확대하면 음식 그림으로 푼다. 식당을 누르면 알리고, 누른 식당은 묶음에서 빼서 크게 찍는다. 지도는 움직이지 않는다
export function createRestaurantOverlayService({ map, onSelect }: CreateRestaurantOverlayServiceParams): RestaurantOverlayService {
  const markers = new Map<string, OverlayMarker>();
  let clusterer: MarkerClusterer | null = null;
  let selectedId: string | null = null;
  let size = restaurantMarkerSize(map.getZoom()!);
  const setBadges = createBadgeLayer(map);

  // 확대 정도가 바뀌어 그림 크기 단계가 달라지면 누른 식당 말고는 모두 새 크기로 찍는다
  const zoomListener = map.addListener("zoom_changed", () => {
    const nextSize = restaurantMarkerSize(map.getZoom()!);
    if (nextSize === size) {
      return;
    }
    size = nextSize;
    for (const [id, entry] of markers) {
      if (id !== selectedId) {
        entry.marker.setIcon(createCategoryMarkerIcon(entry.category, size));
      }
    }
  });

  const clear = () => {
    hideHoverLabel(map);
    clusterer?.setMap(null);
    clusterer = null;
    for (const { marker } of markers.values()) {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    }
    markers.clear();
  };

  // 누른 식당은 묶음에서 빼서 늘 크게, 맨 위에 찍는다
  const raiseSelected = () => {
    const entry = selectedId === null ? undefined : markers.get(selectedId);
    if (!entry) {
      return;
    }
    clusterer!.removeMarker(entry.marker);
    entry.marker.setMap(map);
    entry.marker.setIcon(createCategoryMarkerIcon(entry.category, SELECTED_MARKER_SIZE));
    entry.marker.setZIndex(OVERLAY_SELECTED_Z_INDEX);
  };

  const lowerSelected = () => {
    const entry = selectedId === null ? undefined : markers.get(selectedId);
    if (!entry) {
      return;
    }
    entry.marker.setIcon(createCategoryMarkerIcon(entry.category, size));
    entry.marker.setZIndex(OVERLAY_MARKER_Z_INDEX);
    entry.marker.setMap(null);
    clusterer!.addMarker(entry.marker);
  };

  const render = (restaurants: MapRestaurantPoint[]) => {
    clear();
    if (restaurants.length === 0) {
      return;
    }
    for (const restaurant of restaurants) {
      const marker = new google.maps.Marker({
        position: { lat: restaurant.lat, lng: restaurant.lng },
        title: restaurant.name,
        icon: createCategoryMarkerIcon(restaurant.category, size),
        zIndex: OVERLAY_MARKER_Z_INDEX
      });
      marker.addListener("click", () => onSelect(restaurant.id));
      attachHoverLabel(marker, map);
      markers.set(restaurant.id, { marker, category: restaurant.category });
    }
    clusterer = new MarkerClusterer({
      map,
      markers: [...markers.values()].map(({ marker }) => marker),
      // 전국 식당을 한 번에 받으니, 보이는 곳(과 둘레)의 식당만 묶어 그린다. 지도를 옮기면 다시 묶는다
      algorithm: new SuperClusterViewportAlgorithm({ maxZoom: CLUSTER_MAX_ZOOM }),
      renderer: clusterRenderer
    });
    raiseSelected();
  };

  const select = (restaurantId: string | null) => {
    if (restaurantId === selectedId) {
      return;
    }
    lowerSelected();
    selectedId = restaurantId;
    raiseSelected();
  };

  const dispose = () => {
    clear();
    setBadges([]);
    zoomListener.remove();
    selectedId = null;
  };

  return { render, select, badge: setBadges, dispose };
}
