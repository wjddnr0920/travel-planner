import {
  centerByAddress,
  estimateZoomToFitBounds,
  fitSinglePointWithPadding,
  getOverlayAwareViewportPadding,
  moveCameraSmoothly,
  revealPoint,
  waitForCameraIdle
} from "./geometry";
import { buildPoiInfoContent, type PlaceGuideAction } from "./infoContent";
import { attachHoverLabel, hideHoverLabel, pinHoverLabel } from "./markerHoverLabel";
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
  // 목록에서 고른 장소 핀을 마우스를 올렸을 때처럼 키우고 이름표를 띄워 둔다. 핀이 화면 밖이면 들어올 만큼 옮기고, null이면 내린다
  highlight: (placeId: string | null) => void;
  dispose: () => void;
}

// 찍은 핀과 보통·강조(마우스를 올림, 목록에서 고름) 모양
interface RouteMarkerEntry {
  marker: google.maps.Marker;
  placeId: string;
  icon: google.maps.Icon;
  hoverIcon: google.maps.Icon;
  zIndex: number;
  hoverZIndex: number;
}

export function createRouteMarkerService({
  map,
  infoWindow,
  getItineraryDayOptions,
  getOnAddPlaceToDayFromMap,
  isAttractionNumbered,
  isDisposed
}: CreateRouteMarkerServiceParams): RouteMarkerService {
  const routeMarkers: RouteMarkerEntry[] = [];
  let routeRenderSeq = 0;
  let highlightedPlaceId: string | null = null;
  // 일차를 고르며 지도를 부드럽게 옮기는 중인지. 그동안은 고른 핀을 화면 안으로 옮기지 않고, 다 옮긴 뒤에 본다
  let fitting = false;

  const clearRouteMarkers = () => {
    hideHoverLabel(map);
    pinHoverLabel(map, null);
    for (const { marker } of routeMarkers) {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    }
    routeMarkers.length = 0;
  };

  const emphasize = (entry: RouteMarkerEntry, emphasized: boolean) => {
    entry.marker.setIcon(emphasized ? entry.hoverIcon : entry.icon);
    entry.marker.setZIndex(emphasized ? entry.hoverZIndex : entry.zIndex);
  };

  // 고른 장소 핀(가운데 날의 숙소처럼 출발·도착이 같은 곳이면 둘 다)을 키우고 이름표를 띄운다
  const applyHighlight = () => {
    for (const entry of routeMarkers) {
      emphasize(entry, entry.placeId === highlightedPlaceId);
    }
    pinHoverLabel(map, routeMarkers.find((entry) => entry.placeId === highlightedPlaceId)?.marker ?? null);
  };

  const revealHighlight = () => {
    const entry = routeMarkers.find((item) => item.placeId === highlightedPlaceId);
    if (entry) {
      revealPoint(map, entry.marker.getPosition()!, getOverlayAwareViewportPadding(map));
    }
  };

  const sync = async (
    routePoints: PlanRoutePoint[],
    fallbackQuery: string,
    shouldFit: boolean,
    animate: boolean
  ): Promise<void> => {
    const requestSeq = ++routeRenderSeq;
    fitting = shouldFit && animate;
    clearRouteMarkers();
    const viewportPadding = getOverlayAwareViewportPadding(map);

    if (routePoints.length > 0) {
      const bounds = new google.maps.LatLngBounds();
      const locationKeys = new Set<string>();
      const numbered = isAttractionNumbered();
      // 관광지·식당이 있는 날은 공항을 빼고 맞춘다. 먼 공항까지 담으면 관광지가 한 점에 뭉친다.
      // 공항 핀은 그대로 찍는다. 이동만 하는 날(공항↔숙소)은 둘 다 담는다
      const hasVisits = routePoints.some((point) => point.pointType !== "airport" && point.pointType !== "hotel");
      let markerCount = 0;
      let attractionCount = 0;

      for (const point of routePoints) {
        markerCount += 1;
        const location = new google.maps.LatLng(point.lat, point.lng);
        if (!hasVisits || point.pointType !== "airport") {
          bounds.extend(location);
          locationKeys.add(`${point.lat},${point.lng}`);
        }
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
        const entry: RouteMarkerEntry = {
          marker,
          placeId: point.placeId,
          icon: defaultIcon,
          hoverIcon,
          zIndex: defaultZIndex,
          hoverZIndex
        };
        marker.addListener("mouseover", () => emphasize(entry, true));
        // 목록에서 고른 핀은 마우스를 떼도 크게 둔다
        marker.addListener("mouseout", () => emphasize(entry, entry.placeId === highlightedPlaceId));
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
        routeMarkers.push(entry);
      }
      applyHighlight();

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
          // 다 옮긴 뒤 고른 핀이 화면 밖이면(다른 날의 공항 카드를 눌렀을 때) 들어올 만큼 옮긴다
          await waitForCameraIdle(map);
          if (isDisposed() || requestSeq !== routeRenderSeq) {
            return;
          }
          fitting = false;
          revealHighlight();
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

  const highlight = (placeId: string | null) => {
    highlightedPlaceId = placeId;
    applyHighlight();
    if (!fitting) {
      revealHighlight();
    }
  };

  const dispose = () => {
    routeRenderSeq += 1;
    clearRouteMarkers();
  };

  return {
    sync,
    highlight,
    dispose
  };
}
