import type { RequiredPadding } from "./types";

// 범례 아래에 남길 높이: 맞춘 관광지 핀(46px)이 범례에 가리지 않게 핀 높이와 여유 10px
const DAY_LEGEND_PIN_ROOM = 56;

// 전체 일정 보기에서 지도 위 날 색 범례 아래로 핀이 들어오게 위 여백을 늘린다
export function withDayLegendRoom(map: google.maps.Map, padding: RequiredPadding): RequiredPadding {
  const legend = document.querySelector<HTMLElement>(".map-day-legend")!;
  const mapTop = map.getDiv().getBoundingClientRect().top;
  return {
    ...padding,
    top: Math.max(padding.top, Math.round(legend.getBoundingClientRect().bottom - mapTop + DAY_LEGEND_PIN_ROOM))
  };
}

export function getOverlayAwareViewportPadding(map: google.maps.Map): RequiredPadding {
  const basePadding = 72;
  const safeGap = 24;
  const padding: RequiredPadding = {
    top: basePadding,
    right: basePadding,
    bottom: basePadding,
    left: basePadding
  };
  const mapDiv = map.getDiv() as HTMLElement | null;
  if (!mapDiv) {
    return padding;
  }
  const sidebar = document.querySelector<HTMLElement>(".page--plan .plan-sidebar-overlay");
  if (!sidebar) {
    return padding;
  }
  const mapRect = mapDiv.getBoundingClientRect();
  const sidebarRect = sidebar.getBoundingClientRect();
  const overlapWidth = Math.max(0, Math.min(mapRect.right, sidebarRect.right) - Math.max(mapRect.left, sidebarRect.left));
  const overlapHeight = Math.max(0, Math.min(mapRect.bottom, sidebarRect.bottom) - Math.max(mapRect.top, sidebarRect.top));
  if (overlapWidth <= 0 || overlapHeight <= 0) {
    return padding;
  }

  const touchesLeft = sidebarRect.left <= mapRect.left + 1;
  const touchesRight = sidebarRect.right >= mapRect.right - 1;
  const touchesTop = sidebarRect.top <= mapRect.top + 1;
  const touchesBottom = sidebarRect.bottom >= mapRect.bottom - 1;

  const isLeftDock = touchesLeft && overlapHeight >= mapRect.height * 0.6;
  if (isLeftDock) {
    padding.left = Math.max(padding.left, Math.round(getCoveredWidth(map, RESULT_LIST) + safeGap));
    return padding;
  }

  const isRightDock = touchesRight && overlapHeight >= mapRect.height * 0.6;
  if (isRightDock) {
    padding.right = Math.max(padding.right, Math.round(overlapWidth + safeGap));
    return padding;
  }

  const isBottomDock = touchesBottom && overlapWidth >= mapRect.width * 0.6;
  if (isBottomDock) {
    padding.bottom = Math.max(padding.bottom, Math.round(overlapHeight + safeGap));
    return padding;
  }

  const isTopDock = touchesTop && overlapWidth >= mapRect.width * 0.6;
  if (isTopDock) {
    padding.top = Math.max(padding.top, Math.round(overlapHeight + safeGap));
    return padding;
  }

  if (touchesLeft) {
    padding.left = Math.max(padding.left, Math.round(overlapWidth + safeGap));
  }
  if (touchesRight) {
    padding.right = Math.max(padding.right, Math.round(overlapWidth + safeGap));
  }
  if (touchesTop) {
    padding.top = Math.max(padding.top, Math.round(overlapHeight + safeGap));
  }
  if (touchesBottom) {
    padding.bottom = Math.max(padding.bottom, Math.round(overlapHeight + safeGap));
  }

  return padding;
}

const SIDEBAR = ".page--plan .plan-sidebar-overlay";
// 장소 검색 결과 목록. 펼쳐져 있으면 사이드바 옆을 그만큼 더 가리고, 접으면 버튼만 남아 가리지 않는다
export const RESULT_LIST = ".map-search-results:not(.is-folded)";

// 지도 왼쪽이 가려진 폭(px). 사이드바는 늘 왼쪽을 위아래로 가린다. 그 옆을 더 가리는 것이 있으면 선택자(also)로 준다
export function getCoveredWidth(map: google.maps.Map, also?: string): number {
  const covers = [...document.querySelectorAll(also ? `${SIDEBAR}, ${also}` : SIDEBAR)];
  const right = Math.max(...covers.map((element) => element.getBoundingClientRect().right));
  return right - map.getDiv().getBoundingClientRect().left;
}

// 지도에서 왼쪽이 가려진 폭(covered, 따로 주지 않으면 사이드바)을 빼고 보이는 곳의 범위. 서쪽 끝만 줄어든다
export function getVisibleBounds(map: google.maps.Map, covered = getCoveredWidth(map)): google.maps.LatLngBoundsLiteral {
  const { north, south, east, west } = map.getBounds()!.toJSON();
  const projection = map.getProjection()!;
  const westPoint = projection.fromLatLngToPoint({ lat: north, lng: west })!;
  const visibleWest = projection.fromPointToLatLng(
    new google.maps.Point(westPoint.x + covered / 2 ** map.getZoom()!, westPoint.y)
  )!;
  return { north, south, east, west: visibleWest.lng() };
}

// 왼쪽이 covered만큼 가려진 지도에서 보이는 곳의 가운데가 point가 되게 옮긴다
export function centerVisibleMap(map: google.maps.Map, point: google.maps.LatLng, zoom: number, covered: number): void {
  map.setZoom(zoom);
  map.setCenter(point);
  map.panBy(-covered / 2, 0);
}

// 지도 위 버튼 줄 아래로 남길 높이: 핀이 버튼 줄(범례·종류 칸 포함)에 가리지 않게 핀 높이와 여유
const CONTROLS_PIN_ROOM = 58;

// 왼쪽이 covered만큼 가려진 지도에서 points가 다 보이게 맞춘다. maxZoom보다 더 확대하지는 않는다
export function fitVisibleMap(
  map: google.maps.Map,
  points: Array<google.maps.LatLng | google.maps.LatLngLiteral>,
  maxZoom: number,
  covered: number
): void {
  const bounds = new google.maps.LatLngBounds();
  points.forEach((point) => bounds.extend(point));
  const controls = document.querySelector<HTMLElement>(".map-top-controls")!.getBoundingClientRect();
  const top = controls.bottom - map.getDiv().getBoundingClientRect().top + CONTROLS_PIN_ROOM;
  map.fitBounds(bounds, { left: covered + 20, top, right: 58, bottom: 40 });
  if (map.getZoom()! > maxZoom) {
    centerVisibleMap(map, bounds.getCenter(), maxZoom, covered);
  }
}

export function fitSinglePointWithPadding(
  map: google.maps.Map,
  location: google.maps.LatLng | google.maps.LatLngLiteral,
  padding: number | RequiredPadding,
  targetZoom: number
): void {
  const lat = typeof location.lat === "function" ? location.lat() : location.lat;
  const lng = typeof location.lng === "function" ? location.lng() : location.lng;
  const delta = 0.02;
  const bounds = new google.maps.LatLngBounds(
    { lat: lat - delta, lng: lng - delta },
    { lat: lat + delta, lng: lng + delta }
  );
  map.fitBounds(bounds, padding);
  map.setZoom(targetZoom);
}

// 지도 이동이 끝나기를 기다리는 최대 시간(ms). 움직임이 없으면 idle이 오지 않아, 이 시간이 지나면 더 기다리지 않는다
const CAMERA_IDLE_TIMEOUT_MS = 800;

// 지도 이동 애니메이션이 끝나기를 기다린다
export function waitForCameraIdle(map: google.maps.Map): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      google.maps.event.removeListener(listener);
      resolve();
    }, CAMERA_IDLE_TIMEOUT_MS);
    const listener = google.maps.event.addListenerOnce(map, "idle", () => {
      window.clearTimeout(timer);
      resolve();
    });
  });
}

// 위치가 패딩(사이드바 등)을 뺀 영역 밖이면, 그 영역 끝에 들어올 만큼만 지도를 부드럽게 옮긴다.
// 지도를 처음 그리는 중이라 아직 위치를 잴 수 없으면 옮기지 않는다
export function revealPoint(map: google.maps.Map, position: google.maps.LatLng, padding: RequiredPadding): void {
  const projection = map.getProjection();
  const center = map.getCenter();
  const zoom = map.getZoom();
  if (!projection || !center || zoom === undefined) {
    return;
  }
  const scale = 2 ** zoom;
  const point = projection.fromLatLngToPoint(position)!;
  const middle = projection.fromLatLngToPoint(center)!;
  const { clientWidth: width, clientHeight: height } = map.getDiv();
  const x = (point.x - middle.x) * scale + width / 2;
  const y = (point.y - middle.y) * scale + height / 2;
  const dx = Math.min(0, x - padding.left) + Math.max(0, x - (width - padding.right));
  const dy = Math.min(0, y - padding.top) + Math.max(0, y - (height - padding.bottom));
  if (dx !== 0 || dy !== 0) {
    map.panBy(dx, dy);
  }
}

export async function centerByAddress(map: google.maps.Map, address: string, padding: number | RequiredPadding): Promise<void> {
  const target = address.trim();
  if (!target) {
    return;
  }
  const geocoder = new google.maps.Geocoder();
  const geocode = await geocoder.geocode({ address: target });
  const location = geocode.results?.[0]?.geometry?.location;
  if (!location) {
    return;
  }

  fitSinglePointWithPadding(map, location, padding, 10);
}
