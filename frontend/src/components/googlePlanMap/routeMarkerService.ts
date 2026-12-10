import {
  centerByAddress,
  estimateZoomToFitBounds,
  fitSinglePointWithPadding,
  getOverlayAwareViewportPadding,
  moveCameraSmoothly
} from "./geometry";
import { buildPoiInfoContent, type PlaceGuideAction } from "./infoContent";
import { attachHoverLabel, hideHoverLabel } from "./markerHoverLabel";
import { createRouteMarkerIcon } from "./markerIcons";
import { createCategoryMarkerIcon } from "../restaurants/categoryMarkerIcons";
import type { PlanRoutePoint } from "../../types";
import type { MapItineraryDayOption, MapPlaceSelection } from "./types";

const ROUTE_MARKER_HOVER_SIZE = 38;
// 음식 종류를 아는 식당은 핀 대신 음식 그림으로 찍는다(가운데가 식당 자리). 관광지 핀 폭(34px)에 맞춘 크기(px)
const FOOD_MARKER_SIZE = 36;
const FOOD_MARKER_HOVER_SIZE = 40;
const ROUTE_MARKER_BASE_Z_INDEX = 12;
const ROUTE_MARKER_HOVER_Z_INDEX_OFFSET = 20;
// 마커가 모두 한 곳일 때의 확대 수준
const SINGLE_LOCATION_ZOOM = 13;

interface CreateRouteMarkerServiceParams {
  map: google.maps.Map;
  infoWindow: google.maps.InfoWindow;
  getItineraryDayOptions: () => MapItineraryDayOption[];
  getOnAddPlaceToDayFromMap: () => ((dayIndex: number, place: MapPlaceSelection) => void) | undefined;
  // 관광지 핀에 방문 순서 번호를 붙일지. 아니면 번호 대신 흰 점을 찍는다
  isAttractionNumbered: () => boolean;
  isDisposed: () => boolean;
}

interface RouteMarkerService {
  // animate이면 지도를 부드럽게 옮기고, 아니면(지도를 처음 열 때) 바로 맞춘다
  sync: (routePoints: PlanRoutePoint[], fallbackQuery: string, shouldFit: boolean, animate: boolean) => Promise<void>;
  dispose: () => void;
}

export function createRouteMarkerService({
  map,
  infoWindow,
  getItineraryDayOptions,
  getOnAddPlaceToDayFromMap,
  isAttractionNumbered,
  isDisposed
}: CreateRouteMarkerServiceParams): RouteMarkerService {
  const routeMarkers: google.maps.Marker[] = [];
  let routeRenderSeq = 0;

  const clearRouteMarkers = () => {
    hideHoverLabel(map);
    for (const marker of routeMarkers) {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    }
    routeMarkers.length = 0;
  };

  const sync = async (
    routePoints: PlanRoutePoint[],
    fallbackQuery: string,
    shouldFit: boolean,
    animate: boolean
  ): Promise<void> => {
    const requestSeq = ++routeRenderSeq;
    clearRouteMarkers();
    const viewportPadding = getOverlayAwareViewportPadding(map);

    if (routePoints.length > 0) {
      const bounds = new google.maps.LatLngBounds();
      const locationKeys = new Set<string>();
      const numbered = isAttractionNumbered();
      let markerCount = 0;
      let attractionCount = 0;

      for (const point of routePoints) {
        markerCount += 1;
        const location = new google.maps.LatLng(point.lat, point.lng);
        bounds.extend(location);
        locationKeys.add(`${point.lat},${point.lng}`);
        const pointType = point.pointType ?? "attraction";
        const isAttraction = pointType === "attraction";
        if (isAttraction) {
          attractionCount += 1;
        }
        const defaultIcon = point.category
          ? createCategoryMarkerIcon(point.category, FOOD_MARKER_SIZE)
          : createRouteMarkerIcon(pointType);
        const hoverIcon = point.category
          ? createCategoryMarkerIcon(point.category, FOOD_MARKER_HOVER_SIZE)
          : createRouteMarkerIcon(pointType, ROUTE_MARKER_HOVER_SIZE);
        const defaultZIndex = ROUTE_MARKER_BASE_Z_INDEX + markerCount;
        const hoverZIndex = defaultZIndex + ROUTE_MARKER_HOVER_Z_INDEX_OFFSET;
        const marker = new google.maps.Marker({
          map,
          position: location,
          icon: defaultIcon,
          label: isAttraction
            ? numbered
              ? { text: String(attractionCount), color: "#ffffff", fontSize: "16px", fontWeight: "700" }
              : { text: "●", color: "#ffffff", fontSize: "11px", fontWeight: "700" }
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
        attachHoverLabel(marker, map);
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
        // 마커가 모두 한 곳이면(예: 관광지가 없는 날의 숙소→숙소) 범위가 점이라 한 점으로 맞춘다
        const singleLocation = locationKeys.size === 1;
        const center = bounds.getCenter();
        const fit = () => {
          if (singleLocation) {
            fitSinglePointWithPadding(map, center, viewportPadding, SINGLE_LOCATION_ZOOM);
          } else {
            map.fitBounds(bounds, viewportPadding);
          }
        };

        if (animate) {
          const targetZoom = singleLocation
            ? SINGLE_LOCATION_ZOOM
            : estimateZoomToFitBounds(map, bounds, viewportPadding);
          await moveCameraSmoothly(
            map,
            bounds,
            targetZoom,
            viewportPadding,
            () => isDisposed() || requestSeq !== routeRenderSeq,
            fit
          );
        } else {
          fit();
        }
      }
      return;
    }

    if (!shouldFit) {
      return;
    }

    await centerByAddress(map, fallbackQuery || "Japan", viewportPadding);
    if (isDisposed() || requestSeq !== routeRenderSeq) {
      return;
    }
  };

  const dispose = () => {
    routeRenderSeq += 1;
    clearRouteMarkers();
  };

  return {
    sync,
    dispose
  };
}
