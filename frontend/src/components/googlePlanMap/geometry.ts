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

export type SearchViewport = {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  centerLat: number;
  centerLng: number;
  radiusM: number;
};

export function getSearchViewportFromMap(map: google.maps.Map, padding: RequiredPadding): SearchViewport | null {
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

export async function centerByAddress(
  map: google.maps.Map,
  address: string,
  padding: number | RequiredPadding
): Promise<google.maps.Marker | null> {
  const target = address.trim();
  if (!target) {
    return null;
  }
  const geocoder = new google.maps.Geocoder();
  const geocode = await geocoder.geocode({ address: target });
  const location = geocode.results?.[0]?.geometry?.location;
  if (!location) {
    return null;
  }

  fitSinglePointWithPadding(map, location, padding, 10);
  return new google.maps.Marker({ map, position: location, title: target });
}

