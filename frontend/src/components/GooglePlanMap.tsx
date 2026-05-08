import { useEffect, useMemo, useRef, useState } from "react";
import {
  MarkerClusterer,
  SuperClusterAlgorithm,
  type AlgorithmInput,
  type AlgorithmOutput,
  type Cluster
} from "@googlemaps/markerclusterer";

import { listCommunityPlaces } from "../api";
import type { CommunityPlaceMarker, PlanRoutePoint } from "../types";
import { getGoogleMapsLoader } from "../lib/googleMapsLoader";
import markerAIcon from "../assets/marker-A.svg";
import markerBaseIcon from "../assets/marker-base.svg";
import markerHIcon from "../assets/marker-H.svg";
import markerAirportIcon from "../assets/marker-airport.svg";
import markerAirportRecommendIcon from "../assets/marker-airport-recommend.svg";
import restaurantMarkerIcon from "../assets/marker-restaurant.svg";

interface AirportDirectoryMapPoint {
  id: string;
  code: string;
  name: string;
  lat: number;
  lng: number;
  recommended?: boolean;
}

interface AirportDirectoryFocusRequest extends AirportDirectoryMapPoint {
  requestId: number;
}

interface GooglePlanMapProps {
  points: PlanRoutePoint[];
  fallbackQuery: string;
  selectedDayIndex: number | null;
  routeFitRequestId?: number;
  airportDirectoryPoints?: AirportDirectoryMapPoint[];
  showAirportDirectory?: boolean;
  focusedAirport?: AirportDirectoryFocusRequest | null;
  onAddPlaceFromMap?: (place: { placeName: string; placeId: string; lat?: number; lng?: number }) => void;
}

const CLUSTER_ONLY_ZOOM_THRESHOLD = 10;
type RequiredPadding = { top: number; right: number; bottom: number; left: number };

class ClusterOnlyWhenZoomedOutAlgorithm extends SuperClusterAlgorithm {
  private readonly clusterOnlyZoomThreshold: number;

  constructor(clusterOnlyZoomThreshold: number) {
    super({});
    this.clusterOnlyZoomThreshold = clusterOnlyZoomThreshold;
  }

  calculate(input: AlgorithmInput): AlgorithmOutput {
    const output = super.calculate(input);
    const zoom = input.map.getZoom() ?? 0;
    if (zoom > this.clusterOnlyZoomThreshold) {
      return output;
    }
    return {
      ...output,
      clusters: output.clusters.filter((cluster) => cluster.markers.length > 1)
    };
  }
}

function normalizePlaces(values: PlanRoutePoint[]): PlanRoutePoint[] {
  const out: PlanRoutePoint[] = [];
  for (const value of values) {
    const placeId = value.placeId.trim();
    const placeName = value.placeName.trim();
    if (!placeId || !placeName || !Number.isFinite(value.lat) || !Number.isFinite(value.lng)) {
      continue;
    }
    out.push({
      placeId,
      placeName,
      lat: value.lat,
      lng: value.lng,
      pointType: value.pointType ?? "attraction"
    });
  }
  return out;
}

function normalizeAirportDirectoryPoints(values: AirportDirectoryMapPoint[]): AirportDirectoryMapPoint[] {
  const out: AirportDirectoryMapPoint[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (!value.id.trim() || !value.code.trim() || !value.name.trim()) {
      continue;
    }
    if (!Number.isFinite(value.lat) || !Number.isFinite(value.lng)) {
      continue;
    }
    const key = `${value.id.trim()}:${value.lat.toFixed(6)}:${value.lng.toFixed(6)}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push({
      id: value.id.trim(),
      code: value.code.trim(),
      name: value.name.trim(),
      lat: value.lat,
      lng: value.lng,
      recommended: value.recommended === true
    });
  }
  return out;
}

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

function estimateZoomToFitBounds(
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

function getOverlayAwareViewportPadding(map: google.maps.Map): RequiredPadding {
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

function getSearchViewportFromMap(
  map: google.maps.Map,
  padding: RequiredPadding
): {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  centerLat: number;
  centerLng: number;
  radiusM: number;
} | null {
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

function fitSinglePointWithPadding(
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

function createRestaurantMarkerIcon(size: number): google.maps.Icon {
  const width = size;
  const height = size * (46 / 34);
  return {
    url: restaurantMarkerIcon,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - 1)
  };
}

function createRouteMarkerIcon(type: PlanRoutePoint["pointType"]): google.maps.Icon {
  const width = 34;
  const height = 46;
  const url = type === "airport" ? markerAIcon : type === "hotel" ? markerHIcon : markerBaseIcon;
  return {
    url,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - 1),
    labelOrigin: new google.maps.Point(width / 2, 18.5)
  };
}

function createAirportDirectoryMarkerIcon(recommended?: boolean): google.maps.Icon {
  const width = 34;
  const height = 46;
  return {
    url: recommended ? markerAirportRecommendIcon : markerAirportIcon,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - 1)
  };
}

async function centerByAddress(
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

function buildPoiInfoContent({
  placeId,
  placeName,
  selectedDayIndex,
  onClickAdd
}: {
  placeId: string;
  placeName: string;
  selectedDayIndex: number | null;
  onClickAdd: (() => void) | null;
}): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "map-poi-info";

  const appendCompactDetails = () => {
    const compactCard = document.createElement("gmp-place-details-compact");
    compactCard.className = "map-poi-ui-kit";
    compactCard.setAttribute("orientation", "vertical");
    compactCard.setAttribute("truncation-preferred", "");

    const placeRequest = document.createElement("gmp-place-details-place-request");
    placeRequest.setAttribute("place", placeId);
    compactCard.appendChild(placeRequest);
    compactCard.appendChild(document.createElement("gmp-place-all-content"));
    root.appendChild(compactCard);
  };

  const fullDetailsClass = customElements.get("gmp-place-details");
  if (fullDetailsClass) {
    const detailCard = document.createElement("gmp-place-details");
    detailCard.className = "map-poi-ui-kit";
    detailCard.setAttribute("size", "large");

    const detailCardWithConfigure = detailCard as unknown as {
      configureFromPlace?: (place: google.maps.places.Place) => Promise<void>;
    };
    if (typeof detailCardWithConfigure.configureFromPlace === "function") {
      root.appendChild(detailCard);
      const place = new google.maps.places.Place({
        id: placeId,
        requestedLanguage: "ko",
        requestedRegion: "kr"
      });
      void detailCardWithConfigure.configureFromPlace(place).catch(() => {
        if (detailCard.parentNode === root) {
          root.removeChild(detailCard);
        }
        appendCompactDetails();
      });
    } else {
      appendCompactDetails();
    }
  } else {
    appendCompactDetails();
  }

  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-poi-add-button";
  button.textContent = selectedDayIndex !== null ? `Add to Day ${selectedDayIndex}` : "Select a day to add";
  button.setAttribute("aria-label", `Add ${placeName} to itinerary`);
  const disabled = selectedDayIndex === null || !onClickAdd;
  button.disabled = disabled;
  if (!disabled && onClickAdd) {
    button.addEventListener("click", onClickAdd);
  }
  root.appendChild(button);

  return root;
}

function buildCommunityPlaceInfoContent({
  place,
  selectedDayIndex,
  onClickAdd
}: {
  place: CommunityPlaceMarker;
  selectedDayIndex: number | null;
  onClickAdd: (() => void) | null;
}): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "map-community-info";

  const title = document.createElement("h4");
  title.textContent = place.display_name;
  root.appendChild(title);

  const meta = document.createElement("p");
  const typeText = place.type?.trim() ? place.type.trim() : "Unknown";
  meta.className = "map-community-meta";
  meta.textContent = typeText;
  root.appendChild(meta);

  const address = document.createElement("p");
  address.className = "map-community-address";
  address.textContent = place.address;
  root.appendChild(address);

  const mapLink = document.createElement("a");
  mapLink.className = "map-community-link";
  mapLink.href = place.google_map_url;
  mapLink.target = "_blank";
  mapLink.rel = "noreferrer noopener";
  mapLink.textContent = "Open in Google Maps";
  root.appendChild(mapLink);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-poi-add-button";
  button.textContent = selectedDayIndex !== null ? `Add to Day ${selectedDayIndex}` : "Select a day to add";
  button.setAttribute("aria-label", `Add ${place.display_name} to itinerary`);
  const disabled = selectedDayIndex === null || !onClickAdd;
  button.disabled = disabled;
  if (!disabled && onClickAdd) {
    button.addEventListener("click", onClickAdd);
  }
  root.appendChild(button);

  return root;
}

export default function GooglePlanMap({
  points,
  fallbackQuery,
  selectedDayIndex,
  routeFitRequestId = 0,
  airportDirectoryPoints = [],
  showAirportDirectory = false,
  focusedAirport = null,
  onAddPlaceFromMap
}: GooglePlanMapProps) {
  const mapRef = useRef<HTMLDivElement>(null);
  const selectedDayIndexRef = useRef<number | null>(selectedDayIndex);
  const normalizedPointsRef = useRef<PlanRoutePoint[]>([]);
  const fallbackQueryRef = useRef<string>(fallbackQuery);
  const focusedAirportRef = useRef<AirportDirectoryFocusRequest | null>(focusedAirport);
  const searchCommunityPlacesRef = useRef<(() => void) | null>(null);
  const focusCommunityPlaceRef = useRef<((googlePlaceId: string) => void) | null>(null);
  const focusAirportDirectoryRef = useRef<((airport: AirportDirectoryFocusRequest) => void) | null>(null);
  const syncRouteMarkersRef = useRef<((points: PlanRoutePoint[], fallback: string, shouldFit: boolean) => void) | null>(null);
  const syncAirportDirectoryMarkersRef = useRef<((airports: AirportDirectoryMapPoint[], visible: boolean) => void) | null>(
    null
  );
  const onAddPlaceFromMapRef = useRef<GooglePlanMapProps["onAddPlaceFromMap"]>(onAddPlaceFromMap);
  const [error, setError] = useState<string | null>(null);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);
  const [hasSearchedPlaces, setHasSearchedPlaces] = useState(false);
  const [isPlaceListOpen, setIsPlaceListOpen] = useState(true);
  const [searchedPlaces, setSearchedPlaces] = useState<CommunityPlaceMarker[]>([]);
  const [activePlaceId, setActivePlaceId] = useState<string | null>(null);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
  const normalizedPoints = useMemo(() => normalizePlaces(points), [points]);
  const normalizedAirportDirectoryPoints = useMemo(
    () => normalizeAirportDirectoryPoints(airportDirectoryPoints),
    [airportDirectoryPoints]
  );

  useEffect(() => {
    selectedDayIndexRef.current = selectedDayIndex;
  }, [selectedDayIndex]);

  useEffect(() => {
    normalizedPointsRef.current = normalizedPoints;
  }, [normalizedPoints]);

  useEffect(() => {
    fallbackQueryRef.current = fallbackQuery;
  }, [fallbackQuery]);

  useEffect(() => {
    focusedAirportRef.current = focusedAirport;
    if (!focusedAirport) {
      return;
    }
    focusAirportDirectoryRef.current?.(focusedAirport);
  }, [focusedAirport]);

  useEffect(() => {
    onAddPlaceFromMapRef.current = onAddPlaceFromMap;
  }, [onAddPlaceFromMap]);

  useEffect(() => {
    syncRouteMarkersRef.current?.(normalizedPoints, fallbackQuery, false);
  }, [normalizedPoints, fallbackQuery]);

  useEffect(() => {
    syncRouteMarkersRef.current?.(normalizedPointsRef.current, fallbackQueryRef.current, true);
  }, [routeFitRequestId]);

  useEffect(() => {
    syncAirportDirectoryMarkersRef.current?.(normalizedAirportDirectoryPoints, showAirportDirectory);
  }, [normalizedAirportDirectoryPoints, showAirportDirectory]);

  const handleSearchCommunityPlaces = () => {
    searchCommunityPlacesRef.current?.();
  };
  const handleFocusPlaceFromList = (googlePlaceId: string) => {
    setActivePlaceId(googlePlaceId);
    focusCommunityPlaceRef.current?.(googlePlaceId);
  };

  useEffect(() => {
    let disposed = false;
    searchCommunityPlacesRef.current = null;
    focusCommunityPlaceRef.current = null;
    focusAirportDirectoryRef.current = null;
    syncRouteMarkersRef.current = null;
    syncAirportDirectoryMarkersRef.current = null;

    async function drawMap(): Promise<(() => void) | undefined> {
      if (!mapRef.current) {
        return;
      }

      if (!apiKey) {
        setError("VITE_GOOGLE_MAPS_API_KEY is missing.");
        return;
      }

      setError(null);

      const loader = getGoogleMapsLoader(apiKey);
      await loader.load();
      if (disposed || !mapRef.current) {
        return;
      }

      const map = new google.maps.Map(mapRef.current, {
        center: { lat: 34.6937, lng: 135.5023 },
        zoom: 12,
        gestureHandling: "greedy",
        streetViewControl: false,
        mapTypeControl: false,
        fullscreenControl: true,
        zoomControl: true
      });

      const routeMarkers: google.maps.Marker[] = [];
      const airportDirectoryMarkers: google.maps.Marker[] = [];
      const airportDirectoryMarkerById = new Map<string, google.maps.Marker>();
      const communityMarkers: google.maps.Marker[] = [];
      const communityMarkerByPlaceId = new Map<string, google.maps.Marker>();
      const searchedPlaceById = new Map<string, CommunityPlaceMarker>();
      const clusterZoomTimerIds: number[] = [];
      let markerHighlightTimerId: number | null = null;
      let highlightedMarker: google.maps.Marker | null = null;
      const clearClusterZoomTimers = () => {
        for (const timerId of clusterZoomTimerIds) {
          window.clearTimeout(timerId);
        }
        clusterZoomTimerIds.length = 0;
      };
      const clearMarkerHighlight = () => {
        if (highlightedMarker) {
          highlightedMarker.setIcon(createRestaurantMarkerIcon(38));
          highlightedMarker.setZIndex(10);
          highlightedMarker = null;
        }
      };
      const clearMarkerHighlightTimer = () => {
        if (markerHighlightTimerId !== null) {
          window.clearTimeout(markerHighlightTimerId);
          markerHighlightTimerId = null;
        }
      };
      const highlightMarker = (marker: google.maps.Marker) => {
        clearMarkerHighlightTimer();
        clearMarkerHighlight();
        marker.setIcon(createRestaurantMarkerIcon(46));
        marker.setZIndex(40);
        highlightedMarker = marker;
        markerHighlightTimerId = window.setTimeout(() => {
          clearMarkerHighlight();
          markerHighlightTimerId = null;
        }, 1200);
      };
      const smoothZoomToCluster = (cluster: Cluster, targetMap: google.maps.Map) => {
        clearClusterZoomTimers();
        const startZoom = targetMap.getZoom() ?? 0;
        const viewportPadding = getOverlayAwareViewportPadding(targetMap);
        const estimatedTargetZoom = cluster.bounds
          ? estimateZoomToFitBounds(targetMap, cluster.bounds, viewportPadding)
          : startZoom + 2;
        const clampedTargetZoom = Math.max(startZoom + 1, Math.min(estimatedTargetZoom, 20));
        const totalSteps = Math.max(2, Math.min(8, Math.ceil(clampedTargetZoom - startZoom)));

        targetMap.panTo(cluster.position);
        for (let step = 1; step <= totalSteps; step += 1) {
          const delayMs = step * 120;
          const zoomValue = startZoom + ((clampedTargetZoom - startZoom) * step) / totalSteps;
          const timeoutId = window.setTimeout(() => {
            targetMap.setZoom(zoomValue);
          }, delayMs);
          clusterZoomTimerIds.push(timeoutId);
        }
      };
      const communityClusterer = new MarkerClusterer({
        map,
        algorithm: new ClusterOnlyWhenZoomedOutAlgorithm(CLUSTER_ONLY_ZOOM_THRESHOLD),
        onClusterClick: (_event, cluster, clickedMap) => {
          smoothZoomToCluster(cluster, clickedMap);
        }
      });
      let fallbackMarker: google.maps.Marker | null = null;
      let routeRenderSeq = 0;
      const clearFallbackMarker = () => {
        if (fallbackMarker) {
          fallbackMarker.setMap(null);
          fallbackMarker = null;
        }
      };

      const clearRouteMarkers = () => {
        for (const marker of routeMarkers) {
          google.maps.event.clearInstanceListeners(marker);
          marker.setMap(null);
        }
        routeMarkers.length = 0;
      };

      const clearAirportDirectoryMarkers = () => {
        for (const marker of airportDirectoryMarkers) {
          google.maps.event.clearInstanceListeners(marker);
          marker.setMap(null);
        }
        airportDirectoryMarkers.length = 0;
        airportDirectoryMarkerById.clear();
      };

      const clearCommunityMarkers = () => {
        communityClusterer.clearMarkers();
        communityMarkerByPlaceId.clear();
        searchedPlaceById.clear();
        clearMarkerHighlightTimer();
        clearMarkerHighlight();
        for (const marker of communityMarkers) {
          google.maps.event.clearInstanceListeners(marker);
          marker.setMap(null);
        }
        communityMarkers.length = 0;
      };

      const placesService = new google.maps.places.PlacesService(map);
      const infoWindow = new google.maps.InfoWindow({
        maxWidth: 360
      });

      const clickListener = map.addListener("click", (event: google.maps.MapMouseEvent) => {
        const iconEvent = event as google.maps.IconMouseEvent;
        const placeId = iconEvent.placeId;
        if (!placeId) {
          return;
        }

        iconEvent.stop();

        placesService.getDetails(
          {
            placeId,
            fields: ["name", "geometry"]
          },
          (place, status) => {
            if (disposed || !place || status !== google.maps.places.PlacesServiceStatus.OK) {
              return;
            }

            const placeName = place.name?.trim() || "";
            const position = place.geometry?.location || iconEvent.latLng;
            const lat = position?.lat();
            const lng = position?.lng();
            const currentSelectedDayIndex = selectedDayIndexRef.current;
            const content = buildPoiInfoContent({
              placeId,
              placeName: placeName || "Unknown place",
              selectedDayIndex: currentSelectedDayIndex,
              onClickAdd:
                placeName && currentSelectedDayIndex !== null && onAddPlaceFromMapRef.current
                  ? () => {
                      onAddPlaceFromMapRef.current?.({
                        placeName,
                        placeId,
                        lat: typeof lat === "number" ? lat : undefined,
                        lng: typeof lng === "number" ? lng : undefined
                      });
                      infoWindow.close();
                    }
                  : null
            });

            infoWindow.setContent(content);

            if (position) {
              infoWindow.setPosition(position);
            }
            infoWindow.open({ map });
          }
        );
      });

      let communityAbortController: AbortController | null = null;
      let communityRequestSeq = 0;

      const renderCommunityMarkers = (places: CommunityPlaceMarker[]) => {
        clearCommunityMarkers();

        for (const place of places) {
          searchedPlaceById.set(place.google_place_id, place);
          const marker = new google.maps.Marker({
            position: { lat: place.lat, lng: place.lng },
            title: place.display_name,
            icon: createRestaurantMarkerIcon(38),
            zIndex: 10
          });

          marker.addListener("click", () => {
            setActivePlaceId(place.google_place_id);
            const currentSelectedDayIndex = selectedDayIndexRef.current;
            const content = buildCommunityPlaceInfoContent({
              place,
              selectedDayIndex: currentSelectedDayIndex,
              onClickAdd:
                currentSelectedDayIndex !== null && onAddPlaceFromMapRef.current
                  ? () => {
                    onAddPlaceFromMapRef.current?.({
                      placeName: place.display_name,
                      placeId: place.google_place_id,
                      lat: place.lat,
                      lng: place.lng
                    });
                    infoWindow.close();
                  }
                  : null
            });
            infoWindow.setContent(content);
            const markerPosition = marker.getPosition();
            if (markerPosition) {
              infoWindow.setPosition(markerPosition);
            }
            infoWindow.open({ map, anchor: marker });
          });

          communityMarkers.push(marker);
          communityMarkerByPlaceId.set(place.google_place_id, marker);
        }
        communityClusterer.addMarkers(communityMarkers);
      };

      const buildAirportInfoContent = (airport: AirportDirectoryMapPoint): HTMLDivElement => {
        const content = document.createElement("div");
        content.className = "map-airport-info";
        const title = document.createElement("strong");
        title.textContent = airport.name;
        const code = document.createElement("p");
        code.textContent = airport.code;
        content.appendChild(title);
        content.appendChild(code);
        return content;
      };

      const focusAirportDirectoryMarker = (airport: AirportDirectoryFocusRequest) => {
        const marker = airportDirectoryMarkerById.get(airport.id);
        const markerPosition = marker?.getPosition() ?? new google.maps.LatLng(airport.lat, airport.lng);
        const currentZoom = map.getZoom() ?? 0;
        const viewportPadding = getOverlayAwareViewportPadding(map);
        const targetZoom =
          currentZoom <= CLUSTER_ONLY_ZOOM_THRESHOLD ? CLUSTER_ONLY_ZOOM_THRESHOLD + 2 : Math.max(currentZoom, 12);
        fitSinglePointWithPadding(map, markerPosition, viewportPadding, targetZoom);

        infoWindow.setContent(buildAirportInfoContent(airport));
        infoWindow.setPosition(markerPosition);
        if (marker) {
          infoWindow.open({ map, anchor: marker });
          return;
        }
        infoWindow.open({ map });
      };

      const renderAirportDirectoryMarkers = (airports: AirportDirectoryMapPoint[], visible: boolean) => {
        clearAirportDirectoryMarkers();
        if (!visible || airports.length === 0) {
          return;
        }

        for (const airport of airports) {
          const marker = new google.maps.Marker({
            map,
            position: { lat: airport.lat, lng: airport.lng },
            title: `${airport.name} (${airport.code})`,
            icon: createAirportDirectoryMarkerIcon(airport.recommended),
            zIndex: 8
          });
          airportDirectoryMarkerById.set(airport.id, marker);
          marker.addListener("click", () => {
            focusAirportDirectoryMarker({
              requestId: 0,
              ...airport
            });
          });
          airportDirectoryMarkers.push(marker);
        }
      };
      syncAirportDirectoryMarkersRef.current = (airports, visible) => {
        renderAirportDirectoryMarkers(airports, visible);
      };
      focusAirportDirectoryRef.current = (airport) => {
        focusAirportDirectoryMarker(airport);
      };
      focusCommunityPlaceRef.current = (googlePlaceId: string) => {
        const marker = communityMarkerByPlaceId.get(googlePlaceId);
        const place = searchedPlaceById.get(googlePlaceId);
        if (!marker || !place) {
          setSearchStatus("목록과 지도 마커를 동기화하는 중입니다. 잠시 후 다시 선택해 주세요.");
          return;
        }
        const markerPosition = marker.getPosition();
        if (!markerPosition) {
          return;
        }

        const currentZoom = map.getZoom() ?? 0;
        const viewportPadding = getOverlayAwareViewportPadding(map);
        fitSinglePointWithPadding(map, markerPosition, viewportPadding, currentZoom);
        if (currentZoom <= CLUSTER_ONLY_ZOOM_THRESHOLD) {
          map.setZoom(CLUSTER_ONLY_ZOOM_THRESHOLD + 1);
        }

        highlightMarker(marker);
        const currentSelectedDayIndex = selectedDayIndexRef.current;
        const content = buildCommunityPlaceInfoContent({
          place,
          selectedDayIndex: currentSelectedDayIndex,
          onClickAdd:
            currentSelectedDayIndex !== null && onAddPlaceFromMapRef.current
              ? () => {
                  onAddPlaceFromMapRef.current?.({
                    placeName: place.display_name,
                    placeId: place.google_place_id,
                    lat: place.lat,
                    lng: place.lng
                  });
                  infoWindow.close();
                }
              : null
        });
        infoWindow.setContent(content);
        infoWindow.setPosition(markerPosition);
        infoWindow.open({ map, anchor: marker });
      };

      const loadCommunityMarkersForCurrentView = async () => {
        const viewportPadding = getOverlayAwareViewportPadding(map);
        const viewport = getSearchViewportFromMap(map, viewportPadding);
        if (!viewport) {
          setSearchStatus("지도가 아직 준비되지 않았습니다. 잠시 후 다시 시도해 주세요.");
          return;
        }

        const requestSeq = ++communityRequestSeq;

        communityAbortController?.abort();
        const controller = new AbortController();
        communityAbortController = controller;
        setHasSearchedPlaces(true);
        setIsPlaceListOpen(true);
        setSearchedPlaces([]);
        setActivePlaceId(null);
        setSearchStatus("식당 검색 중...");

        try {
          const places = await listCommunityPlaces({
            minLat: viewport.minLat,
            maxLat: viewport.maxLat,
            minLng: viewport.minLng,
            maxLng: viewport.maxLng,
            centerLat: viewport.centerLat,
            centerLng: viewport.centerLng,
            radiusM: viewport.radiusM,
            limit: 500,
            signal: controller.signal
          });
          if (disposed || requestSeq !== communityRequestSeq) {
            return;
          }
          const visiblePlaces = places.filter(
            (place) =>
              place.lat >= viewport.minLat &&
              place.lat <= viewport.maxLat &&
              place.lng >= viewport.minLng &&
              place.lng <= viewport.maxLng
          );
          setSearchedPlaces(visiblePlaces);
          renderCommunityMarkers(visiblePlaces);
          if (visiblePlaces.length === 0) {
            setSearchStatus("보이는 지도 영역에서 식당을 찾지 못했습니다.");
          } else {
            setSearchStatus(`${visiblePlaces.length}개의 식당을 표시했습니다.`);
          }
        } catch (err) {
          if (disposed || controller.signal.aborted) {
            return;
          }
          console.error("Failed to load community place markers", err);
          setSearchStatus("식당 검색에 실패했습니다. 잠시 후 다시 시도해 주세요.");
        }
      };
      searchCommunityPlacesRef.current = () => {
        void loadCommunityMarkersForCurrentView();
      };
      setSearchStatus("지도를 이동/확대한 뒤 '식당 검색' 버튼을 눌러 주세요.");

      const renderRouteMarkers = async (
        routePoints: PlanRoutePoint[],
        nextFallbackQuery: string,
        shouldFit: boolean
      ) => {
        const requestSeq = ++routeRenderSeq;
        clearRouteMarkers();
        clearFallbackMarker();
        const viewportPadding = getOverlayAwareViewportPadding(map);

        if (routePoints.length > 0) {
          const bounds = new google.maps.LatLngBounds();
          let markerCount = 0;
          let attractionCount = 0;

          for (const point of routePoints) {
            markerCount += 1;
            const location = new google.maps.LatLng(point.lat, point.lng);
            bounds.extend(location);
            const pointType = point.pointType ?? "attraction";
            const isAttraction = pointType === "attraction";
            if (isAttraction) {
              attractionCount += 1;
            }
            const marker = new google.maps.Marker({
              map,
              position: location,
              icon: createRouteMarkerIcon(pointType),
              label: isAttraction
                ? {
                    text: String(attractionCount),
                    color: "#ffffff",
                    fontSize: "16px",
                    fontWeight: "700"
                  }
                : undefined,
              title: point.placeName
            });
            marker.addListener("click", () => {
              const placeName = point.placeName.trim() || "Unknown place";
              const currentSelectedDayIndex = selectedDayIndexRef.current;
              const content = buildPoiInfoContent({
                placeId: point.placeId,
                placeName,
                selectedDayIndex: currentSelectedDayIndex,
                onClickAdd:
                  currentSelectedDayIndex !== null && onAddPlaceFromMapRef.current
                    ? () => {
                        onAddPlaceFromMapRef.current?.({
                          placeName,
                          placeId: point.placeId,
                          lat: point.lat,
                          lng: point.lng
                        });
                        infoWindow.close();
                      }
                    : null
              });
              infoWindow.setContent(content);
              const markerPosition = marker.getPosition();
              if (markerPosition) {
                infoWindow.setPosition(markerPosition);
              }
              infoWindow.open({ map, anchor: marker });
            });
            routeMarkers.push(marker);
          }

          if (shouldFit) {
            if (markerCount > 1) {
              map.fitBounds(bounds, viewportPadding);
            } else if (markerCount === 1) {
              fitSinglePointWithPadding(map, bounds.getCenter(), viewportPadding, 13);
            }
          }
          return;
        }

        if (!shouldFit) {
          return;
        }

        const nextFallbackMarker = await centerByAddress(map, nextFallbackQuery || "Japan", viewportPadding);
        if (disposed || requestSeq !== routeRenderSeq) {
          nextFallbackMarker?.setMap(null);
        } else {
          fallbackMarker = nextFallbackMarker;
        }
      };
      syncRouteMarkersRef.current = (routePoints, nextFallbackQuery, shouldFit) => {
        void renderRouteMarkers(routePoints, nextFallbackQuery, shouldFit);
      };
      void renderRouteMarkers(normalizedPointsRef.current, fallbackQueryRef.current, true);

      renderAirportDirectoryMarkers(normalizedAirportDirectoryPoints, showAirportDirectory);
      if (focusedAirportRef.current) {
        focusAirportDirectoryMarker(focusedAirportRef.current);
      }

      return () => {
        communityAbortController?.abort();
        clearClusterZoomTimers();
        searchCommunityPlacesRef.current = null;
        focusCommunityPlaceRef.current = null;
        focusAirportDirectoryRef.current = null;
        syncRouteMarkersRef.current = null;
        syncAirportDirectoryMarkersRef.current = null;
        clearRouteMarkers();
        clearAirportDirectoryMarkers();
        clearCommunityMarkers();
        clickListener.remove();
        infoWindow.close();
        clearFallbackMarker();
      };
    }

    let detachMapListeners: (() => void) | undefined;

    void drawMap()
      .then((cleanup) => {
        if (disposed) {
          cleanup?.();
          return;
        }
        detachMapListeners = cleanup;
      })
      .catch((err: unknown) => {
        if (disposed) {
          return;
        }
        const message = err instanceof Error ? err.message : "Failed to load map.";
        setError(message);
      });

    return () => {
      disposed = true;
      searchCommunityPlacesRef.current = null;
      focusCommunityPlaceRef.current = null;
      focusAirportDirectoryRef.current = null;
      syncRouteMarkersRef.current = null;
      syncAirportDirectoryMarkersRef.current = null;
      if (detachMapListeners) {
        detachMapListeners();
      }
    };
  }, [apiKey]);

  return (
    <div className="map-canvas-wrap">
      <div ref={mapRef} className="map-canvas" />
      <div className="map-search-panel">
        <button type="button" className="map-search-button" onClick={handleSearchCommunityPlaces}>
          식당 검색
        </button>
        {searchStatus ? <p className="map-search-status">{searchStatus}</p> : null}
        {hasSearchedPlaces ? (
          <div className="map-search-results">
            <button
              type="button"
              className="map-search-toggle"
              onClick={() => setIsPlaceListOpen((prev) => !prev)}
              aria-expanded={isPlaceListOpen}
            >
              {isPlaceListOpen
                ? `식당 목록 감추기 (${searchedPlaces.length})`
                : `식당 목록 펼치기 (${searchedPlaces.length})`}
            </button>
            {isPlaceListOpen ? (
              searchedPlaces.length > 0 ? (
                <ul className="map-search-list">
                  {searchedPlaces.map((place) => (
                    <li
                      key={place.google_place_id}
                      className={`map-search-list-item${activePlaceId === place.google_place_id ? " is-active" : ""}`}
                    >
                      <button
                        type="button"
                        className="map-search-list-item-button"
                        onClick={() => handleFocusPlaceFromList(place.google_place_id)}
                        aria-label={`${place.display_name} 위치로 이동`}
                      >
                        <div className="map-search-item-head">
                          <strong>{place.display_name}</strong>
                          {place.type ? <span>{place.type}</span> : null}
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="map-search-empty">검색된 식당이 없습니다.</p>
              )
            ) : null}
          </div>
        ) : null}
      </div>
      {error ? <div className="map-fallback">{error}</div> : null}
    </div>
  );
}
