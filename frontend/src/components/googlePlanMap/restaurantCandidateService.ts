import { getOverlayAwareViewportPadding } from "./geometry";
import { attachHoverLabel, hideHoverLabel, showHoverLabel } from "./markerHoverLabel";
import { createCategoryMarkerIcon } from "../restaurants/categoryMarkerIcons";
import type { RestaurantCandidateMapPoint, RestaurantFocusRequest, RestaurantSearchArea } from "./types";

// 후보 식당의 음식 그림 크기(px). 식당 지도의 확대 15와 같고, 고른 후보는 크게 찍는다
const CANDIDATE_MARKER_SIZE = 32;
const CANDIDATE_MARKER_FOCUS_SIZE = 44;
const CANDIDATE_MARKER_BASE_Z_INDEX = 6;
const CANDIDATE_MARKER_FOCUS_Z_INDEX = 30;
// 목록에서 마우스를 올린 후보는 고른 후보보다도 위에 둔다
const CANDIDATE_MARKER_HOVER_Z_INDEX = 40;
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
  hover: (id: string | null) => void;
  dispose: () => void;
}

// 후보 마커와 그 식당의 음식 그림(보통 크기, 고른 크기)
interface CandidateMarker {
  marker: google.maps.Marker;
  icon: google.maps.Icon;
  focusIcon: google.maps.Icon;
}

// 식당 고르기 창의 후보 식당 마커와 검색 반경 원. 마커를 누르면 그 식당을 창의 목록에서 고르고,
// 목록 카드에 마우스를 올리면 그 마커를 맨 위로 올려 이름표를 띄운다(지도는 그대로)
export function createRestaurantCandidateService({
  map,
  onSelectRestaurantFromMap
}: CreateRestaurantCandidateServiceParams): RestaurantCandidateService {
  const markers = new Map<string, CandidateMarker>();
  let focusedId: string | null = null;
  let hoveredId: string | null = null;
  let circle: google.maps.Circle | null = null;
  let areaKey = "";

  const clearMarkers = () => {
    hideHoverLabel(map);
    for (const { marker } of markers.values()) {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    }
    markers.clear();
  };

  // 고른 식당 마커만 크게 찍는다. 마우스를 올린 후보면 커진 그림 위로 이름표를 다시 띄운다
  const setFocused = (id: string | null) => {
    const previous = focusedId === null ? undefined : markers.get(focusedId);
    previous?.marker.setIcon(previous.icon);
    previous?.marker.setZIndex(CANDIDATE_MARKER_BASE_Z_INDEX);
    focusedId = id;
    const next = id === null ? undefined : markers.get(id);
    next?.marker.setIcon(next.focusIcon);
    next?.marker.setZIndex(id === hoveredId ? CANDIDATE_MARKER_HOVER_Z_INDEX : CANDIDATE_MARKER_FOCUS_Z_INDEX);
    if (next && id === hoveredId) {
      showHoverLabel(map, next.marker);
    }
  };

  // 목록에서 마우스를 올린 후보: 그 마커를 맨 위로 올리고 이름표를 띄운다. null이면 내린다
  const hover = (id: string | null) => {
    const previous = hoveredId === null ? undefined : markers.get(hoveredId);
    if (previous) {
      previous.marker.setZIndex(hoveredId === focusedId ? CANDIDATE_MARKER_FOCUS_Z_INDEX : CANDIDATE_MARKER_BASE_Z_INDEX);
      hideHoverLabel(map);
    }
    hoveredId = id;
    const next = id === null ? undefined : markers.get(id);
    if (next) {
      next.marker.setZIndex(CANDIDATE_MARKER_HOVER_Z_INDEX);
      showHoverLabel(map, next.marker);
    }
  };

  const render = (candidates: RestaurantCandidateMapPoint[], area: RestaurantSearchArea | null) => {
    clearMarkers();
    for (const candidate of candidates) {
      const icon = createCategoryMarkerIcon(candidate.category, CANDIDATE_MARKER_SIZE);
      const marker = new google.maps.Marker({
        map,
        position: { lat: candidate.lat, lng: candidate.lng },
        title: candidate.name,
        icon,
        opacity: FIT_OPACITY[candidate.fit],
        zIndex: CANDIDATE_MARKER_BASE_Z_INDEX
      });
      marker.addListener("click", () => {
        setFocused(candidate.id);
        onSelectRestaurantFromMap(candidate.id);
      });
      attachHoverLabel(marker, map);
      markers.set(candidate.id, {
        marker,
        icon,
        focusIcon: createCategoryMarkerIcon(candidate.category, CANDIDATE_MARKER_FOCUS_SIZE)
      });
    }
    setFocused(focusedId !== null && markers.has(focusedId) ? focusedId : null);
    // 종류나 반경을 바꿔 다시 찍어도 마우스를 올린 후보가 남아 있으면 다시 띄운다(지운 마커의 이름표는 위에서 내렸다)
    const hovered = hoveredId;
    hoveredId = null;
    hover(hovered);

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
    const entry = markers.get(request.id);
    if (!entry) {
      return;
    }
    setFocused(request.id);
    map.panTo(entry.marker.getPosition()!);
  };

  const dispose = () => {
    clearMarkers();
    circle?.setMap(null);
    circle = null;
    areaKey = "";
    focusedId = null;
    hoveredId = null;
  };

  return { render, focus, hover, dispose };
}
