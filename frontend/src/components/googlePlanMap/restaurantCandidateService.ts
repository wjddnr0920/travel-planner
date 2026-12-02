import { getOverlayAwareViewportPadding } from "./geometry";
import { createRouteMarkerIcon } from "./markerIcons";
import type { RestaurantCandidateMapPoint, RestaurantFocusRequest, RestaurantSearchArea } from "./types";

const CANDIDATE_MARKER_SIZE = 28;
const CANDIDATE_MARKER_FOCUS_SIZE = 38;
const CANDIDATE_MARKER_BASE_Z_INDEX = 6;
const CANDIDATE_MARKER_FOCUS_Z_INDEX = 30;
// 식사 판정별 마커 불투명도. 영업시간 미확인·그 시간에 영업 안 함은 흐리게 찍는다
const FIT_OPACITY: Record<RestaurantCandidateMapPoint["fit"], number> = { open: 1, unknown: 0.7, closed: 0.4 };
const SEARCH_AREA_COLOR = "#3f66ab";

interface CreateRestaurantCandidateServiceParams {
  map: google.maps.Map;
  onSelectRestaurantFromMap: (restaurantId: string) => void;
}

interface RestaurantCandidateService {
  render: (candidates: RestaurantCandidateMapPoint[], area: RestaurantSearchArea | null) => void;
  focus: (request: RestaurantFocusRequest) => void;
  dispose: () => void;
}

// 식당 고르기 창의 후보 식당 마커와 검색 반경 원. 마커를 누르면 그 식당을 창의 목록에서 고른다
export function createRestaurantCandidateService({
  map,
  onSelectRestaurantFromMap
}: CreateRestaurantCandidateServiceParams): RestaurantCandidateService {
  const markers = new Map<string, google.maps.Marker>();
  const defaultIcon = createRouteMarkerIcon("restaurant", CANDIDATE_MARKER_SIZE);
  const focusIcon = createRouteMarkerIcon("restaurant", CANDIDATE_MARKER_FOCUS_SIZE);
  let focusedId: string | null = null;
  let circle: google.maps.Circle | null = null;
  let areaKey = "";

  const clearMarkers = () => {
    for (const marker of markers.values()) {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    }
    markers.clear();
  };

  // 고른 식당 마커만 크게 찍는다
  const setFocused = (id: string | null) => {
    const previous = focusedId === null ? undefined : markers.get(focusedId);
    previous?.setIcon(defaultIcon);
    previous?.setZIndex(CANDIDATE_MARKER_BASE_Z_INDEX);
    focusedId = id;
    const next = id === null ? undefined : markers.get(id);
    next?.setIcon(focusIcon);
    next?.setZIndex(CANDIDATE_MARKER_FOCUS_Z_INDEX);
  };

  const render = (candidates: RestaurantCandidateMapPoint[], area: RestaurantSearchArea | null) => {
    clearMarkers();
    for (const candidate of candidates) {
      const marker = new google.maps.Marker({
        map,
        position: { lat: candidate.lat, lng: candidate.lng },
        title: candidate.name,
        icon: defaultIcon,
        opacity: FIT_OPACITY[candidate.fit],
        zIndex: CANDIDATE_MARKER_BASE_Z_INDEX
      });
      marker.addListener("click", () => {
        setFocused(candidate.id);
        onSelectRestaurantFromMap(candidate.id);
      });
      markers.set(candidate.id, marker);
    }
    setFocused(focusedId !== null && markers.has(focusedId) ? focusedId : null);

    // 검색 반경이 바뀔 때만 원을 다시 그리고 지도를 원에 맞춘다(후보만 바뀌면 보던 곳 그대로)
    const nextAreaKey = area ? `${area.lat},${area.lng},${area.radiusM}` : "";
    if (nextAreaKey === areaKey) {
      return;
    }
    areaKey = nextAreaKey;
    circle?.setMap(null);
    circle = null;
    if (!area) {
      return;
    }
    circle = new google.maps.Circle({
      map,
      center: { lat: area.lat, lng: area.lng },
      radius: area.radiusM,
      strokeColor: SEARCH_AREA_COLOR,
      strokeOpacity: 0.7,
      strokeWeight: 2,
      fillColor: SEARCH_AREA_COLOR,
      fillOpacity: 0.06,
      // 원 안의 지도 장소도 눌러서 식당으로 고를 수 있어야 한다
      clickable: false
    });
    map.fitBounds(circle.getBounds()!, getOverlayAwareViewportPadding(map));
  };

  const focus = (request: RestaurantFocusRequest) => {
    const marker = markers.get(request.id);
    if (!marker) {
      return;
    }
    setFocused(request.id);
    map.panTo(marker.getPosition()!);
  };

  const dispose = () => {
    clearMarkers();
    circle?.setMap(null);
    circle = null;
    areaKey = "";
    focusedId = null;
  };

  return { render, focus, dispose };
}
