import type { RequiredPadding } from "./types";

function toRadians(degree: number): number {
  return (degree * Math.PI) / 180;
}

function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const earthRadiusM = 6371000;
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return earthRadiusM * c;
}

function latRad(lat: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  const radX2 = Math.log((1 + sin) / (1 - sin)) / 2;
  return Math.max(Math.min(radX2, Math.PI), -Math.PI) / 2;
}

function toMercatorY(lat: number): number {
  const sin = Math.sin((lat * Math.PI) / 180);
  return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI);
}

function mercatorYToLat(y: number): number {
  const n = Math.PI - 2 * Math.PI * y;
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}

function normalizeLng(lng: number): number {
  let out = lng;
  while (out > 180) {
    out -= 360;
  }
  while (out < -180) {
    out += 360;
  }
  return out;
}

export function estimateZoomToFitBounds(
  map: google.maps.Map,
  bounds: google.maps.LatLngBounds,
  padding: number | RequiredPadding = 96
): number {
  const ne = bounds.getNorthEast();
  const sw = bounds.getSouthWest();
  const mapDiv = map.getDiv() as HTMLElement;
  const paddingTop = typeof padding === "number" ? padding : padding.top;
  const paddingRight = typeof padding === "number" ? padding : padding.right;
  const paddingBottom = typeof padding === "number" ? padding : padding.bottom;
  const paddingLeft = typeof padding === "number" ? padding : padding.left;
  const mapWidth = Math.max(1, mapDiv.clientWidth - paddingLeft - paddingRight);
  const mapHeight = Math.max(1, mapDiv.clientHeight - paddingTop - paddingBottom);

  const latFraction = Math.abs((latRad(ne.lat()) - latRad(sw.lat())) / Math.PI);
  let lngDiff = ne.lng() - sw.lng();
  if (lngDiff < 0) {
    lngDiff += 360;
  }
  const lngFraction = Math.abs(lngDiff / 360);

  const worldPx = 256;
  const maxZoom = 21;
  const latZoom =
    latFraction > 0 ? Math.floor(Math.log(mapHeight / worldPx / latFraction) / Math.LN2) : maxZoom;
  const lngZoom = lngFraction > 0 ? Math.floor(Math.log(mapWidth / worldPx / lngFraction) / Math.LN2) : maxZoom;

  return Math.max(0, Math.min(maxZoom, latZoom, lngZoom));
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
    padding.left = Math.max(padding.left, Math.round(overlapWidth + safeGap));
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

type SearchViewport = {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  centerLat: number;
  centerLng: number;
  radiusM: number;
};

function getSearchViewportFromMap(map: google.maps.Map, padding: RequiredPadding): SearchViewport | null {
  const bounds = map.getBounds();
  const center = map.getCenter();
  const mapDiv = map.getDiv() as HTMLElement | null;
  if (!bounds || !center || !mapDiv) {
    return null;
  }
  const width = Math.max(1, mapDiv.clientWidth);
  const height = Math.max(1, mapDiv.clientHeight);

  const leftRatio = Math.min(0.45, Math.max(0, padding.left / width));
  const rightRatio = Math.min(0.45, Math.max(0, padding.right / width));
  const topRatio = Math.min(0.45, Math.max(0, padding.top / height));
  const bottomRatio = Math.min(0.45, Math.max(0, padding.bottom / height));
  if (leftRatio + rightRatio >= 0.98 || topRatio + bottomRatio >= 0.98) {
    return null;
  }

  const northEast = bounds.getNorthEast();
  const southWest = bounds.getSouthWest();
  const rawWest = southWest.lng();
  const rawEast = northEast.lng();
  if (rawEast < rawWest) {
    return null;
  }

  const lngSpan = rawEast - rawWest;
  const visibleWest = rawWest + lngSpan * leftRatio;
  const visibleEast = rawEast - lngSpan * rightRatio;
  if (visibleEast <= visibleWest) {
    return null;
  }

  const yTop = toMercatorY(northEast.lat());
  const yBottom = toMercatorY(southWest.lat());
  const ySpan = yBottom - yTop;
  const visibleTopY = yTop + ySpan * topRatio;
  const visibleBottomY = yBottom - ySpan * bottomRatio;
  if (visibleBottomY <= visibleTopY) {
    return null;
  }

  const maxLat = mercatorYToLat(visibleTopY);
  const minLat = mercatorYToLat(visibleBottomY);
  const minLng = normalizeLng(visibleWest);
  const maxLng = normalizeLng(visibleEast);
  const centerLat = mercatorYToLat((visibleTopY + visibleBottomY) / 2);
  const centerLng = normalizeLng((visibleWest + visibleEast) / 2);
  const radiusM = haversineDistanceMeters(centerLat, centerLng, maxLat, maxLng);

  return {
    minLat,
    maxLat,
    minLng,
    maxLng,
    centerLat,
    centerLng,
    radiusM: Math.max(1, Math.round(radiusM))
  };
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

// 지도 이동 한 단계를 기다리는 최대 시간(ms). 움직임이 없으면 idle이 오지 않아, 이 시간이 지나면 다음 단계로 넘어간다
const CAMERA_STEP_TIMEOUT_MS = 800;

// 지도 이동 애니메이션이 끝나기를 기다린다
export function waitForCameraIdle(map: google.maps.Map): Promise<void> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      google.maps.event.removeListener(listener);
      resolve();
    }, CAMERA_STEP_TIMEOUT_MS);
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

// 패딩(사이드바 등)을 뺀 영역에 지금 보이는 범위. 계산할 수 없으면 지도 전체 범위
function getVisibleBounds(map: google.maps.Map, padding: RequiredPadding): google.maps.LatLngBounds | undefined {
  const viewport = getSearchViewportFromMap(map, padding);
  if (!viewport) {
    return map.getBounds() ?? undefined;
  }
  return new google.maps.LatLngBounds(
    { lat: viewport.minLat, lng: viewport.minLng },
    { lat: viewport.maxLat, lng: viewport.maxLng }
  );
}

// 지도를 target 범위로 부드럽게 옮긴다. Google 지도는 확대 수준이 크게 바뀌면 애니메이션 없이 바로 바꾸므로,
// 지금 보이는 범위와 target을 모두 담는 확대 수준까지 한 단계씩 줄이고, target 가운데로 옮긴 뒤 targetZoom 가까이까지 한 단계씩 키운다.
// 마지막 맞추기(확대 수준 1단계 안)는 finish가 한다. 다른 이동이 시작되면(isStale) 멈춘다
export async function moveCameraSmoothly(
  map: google.maps.Map,
  target: google.maps.LatLngBounds,
  targetZoom: number,
  padding: RequiredPadding,
  isStale: () => boolean,
  finish: () => void
): Promise<void> {
  const current = getVisibleBounds(map, padding);
  const currentZoom = map.getZoom();
  if (!current || currentZoom === undefined) {
    finish();
    return;
  }

  // 먼저 줄일 확대 수준: target이 보이지 않으면 지금 범위와 target을 모두 담는 수준까지,
  // target 수준이 지금보다 낮으면 그 수준까지 줄인다
  const targetVisible = current.contains(target.getNorthEast()) && current.contains(target.getSouthWest());
  const unionZoom = targetVisible ? currentZoom : estimateZoomToFitBounds(map, current.union(target), padding);
  const outZoom = Math.min(currentZoom, unionZoom, targetZoom);

  // 확대 수준이 1단계 안에서만 바뀌면 Google 지도가 부드럽게 옮긴다
  if (currentZoom - outZoom <= 1 && Math.abs(targetZoom - currentZoom) <= 1) {
    finish();
    return;
  }

  for (let zoom = currentZoom - 1; zoom >= outZoom; zoom -= 1) {
    map.setZoom(zoom);
    await waitForCameraIdle(map);
    if (isStale()) {
      return;
    }
  }

  // 지금 범위와 target을 모두 담는 확대 수준이라 옮기는 거리가 한 화면 안이다
  map.panTo(target.getCenter());
  await waitForCameraIdle(map);
  if (isStale()) {
    return;
  }

  for (let zoom = outZoom + 1; zoom < targetZoom; zoom += 1) {
    map.setZoom(zoom);
    await waitForCameraIdle(map);
    if (isStale()) {
      return;
    }
  }

  finish();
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
