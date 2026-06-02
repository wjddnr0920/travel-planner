import { centerByAddress, fitSinglePointWithPadding, getOverlayAwareViewportPadding } from "./geometry";
import { buildPoiInfoContent, type PlaceGuideAction } from "./infoContent";
import { createRouteMarkerIcon } from "./markerIcons";
import type { PlanRoutePoint } from "../../types";
import type { MapItineraryDayOption, MapPlaceSelection } from "./types";

const ROUTE_MARKER_HOVER_SIZE = 38;
const ROUTE_MARKER_BASE_Z_INDEX = 12;
const ROUTE_MARKER_HOVER_Z_INDEX_OFFSET = 20;

interface CreateRouteMarkerServiceParams {
  map: google.maps.Map;
  infoWindow: google.maps.InfoWindow;
  getItineraryDayOptions: () => MapItineraryDayOption[];
  getOnAddPlaceToDayFromMap: () => ((dayIndex: number, place: MapPlaceSelection) => void) | undefined;
  isDisposed: () => boolean;
}

interface RouteMarkerService {
  sync: (routePoints: PlanRoutePoint[], fallbackQuery: string, shouldFit: boolean) => Promise<void>;
  dispose: () => void;
}

export function createRouteMarkerService({
  map,
  infoWindow,
  getItineraryDayOptions,
  getOnAddPlaceToDayFromMap,
  isDisposed
}: CreateRouteMarkerServiceParams): RouteMarkerService {
  const routeMarkers: google.maps.Marker[] = [];
  let fallbackMarker: google.maps.Marker | null = null;
  let routeRenderSeq = 0;

  const clearRouteMarkers = () => {
    for (const marker of routeMarkers) {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    }
    routeMarkers.length = 0;
  };

  const clearFallbackMarker = () => {
    if (fallbackMarker) {
      fallbackMarker.setMap(null);
      fallbackMarker = null;
    }
  };

  const sync = async (routePoints: PlanRoutePoint[], fallbackQuery: string, shouldFit: boolean): Promise<void> => {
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
        const defaultIcon = createRouteMarkerIcon(pointType);
        const hoverIcon = createRouteMarkerIcon(pointType, ROUTE_MARKER_HOVER_SIZE);
        const defaultZIndex = ROUTE_MARKER_BASE_Z_INDEX + markerCount;
        const hoverZIndex = defaultZIndex + ROUTE_MARKER_HOVER_Z_INDEX_OFFSET;
        const marker = new google.maps.Marker({
          map,
          position: location,
          icon: defaultIcon,
          label: isAttraction
            ? {
                text: String(attractionCount),
                color: "#ffffff",
                fontSize: "16px",
                fontWeight: "700"
              }
            : undefined,
          title: point.placeName,
          zIndex: defaultZIndex
        });
        marker.addListener("mouseover", () => {
          marker.setIcon(hoverIcon);
          marker.setZIndex(hoverZIndex);
        });
        marker.addListener("mouseout", () => {
          marker.setIcon(defaultIcon);
          marker.setZIndex(defaultZIndex);
        });
        marker.addListener("click", () => {
          const onAddPlaceToDay = getOnAddPlaceToDayFromMap();
          const guideActions: PlaceGuideAction[] = onAddPlaceToDay && point.pointType === "attraction"
            ? getItineraryDayOptions().map((day) => ({
                label: day.label,
                onSelect: () => {
                  onAddPlaceToDay(day.dayIndex, {
                    placeName: point.placeName,
                    placeId: point.placeId,
                    lat: point.lat,
                    lng: point.lng
                  });
                  infoWindow.close();
                }
              }))
            : [];
          const content = buildPoiInfoContent({
            placeId: point.placeId,
            guideActions
          });
          infoWindow.setHeaderContent(null);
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

    const nextFallbackMarker = await centerByAddress(map, fallbackQuery || "Japan", viewportPadding);
    if (isDisposed() || requestSeq !== routeRenderSeq) {
      nextFallbackMarker?.setMap(null);
    } else {
      fallbackMarker = nextFallbackMarker;
    }
  };

  const dispose = () => {
    routeRenderSeq += 1;
    clearRouteMarkers();
    clearFallbackMarker();
  };

  return {
    sync,
    dispose
  };
}
