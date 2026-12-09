import { fitSinglePointWithPadding, getOverlayAwareViewportPadding } from "./geometry";
import { buildPoiInfoContent } from "./infoContent";
import { attachHoverLabel, hideHoverLabel } from "./markerHoverLabel";
import { createAirportDirectoryMarkerIcon } from "./markerIcons";
import type { AirportDirectoryFocusRequest, AirportDirectoryMapPoint } from "./types";

const AIRPORT_DIRECTORY_MARKER_HOVER_SIZE = 38;
// 공항 선택 창을 연 동안에는 일정 핀(12 + 순번, 마우스를 올리면 20 더)보다 위에 둔다.
// 지금 공항 자리에는 일정의 공항 핀이 같은 크기로 겹쳐 있어서, 아래에 있으면 그 공항을 지도에서 고를 수 없다
const AIRPORT_DIRECTORY_MARKER_BASE_Z_INDEX = 100;
const AIRPORT_DIRECTORY_MARKER_HOVER_Z_INDEX = 120;
const AIRPORT_DIRECTORY_OPEN_ZOOM = 8;

interface CreateAirportDirectoryServiceParams {
  map: google.maps.Map;
  infoWindow: google.maps.InfoWindow;
  onSelectAirportFromMap?: (airportCode: string) => void;
}

interface AirportDirectoryService {
  render: (airports: AirportDirectoryMapPoint[], visible: boolean) => void;
  focus: (airport: AirportDirectoryFocusRequest) => void;
  dispose: () => void;
}

export function createAirportDirectoryService({
  map,
  infoWindow,
  onSelectAirportFromMap
}: CreateAirportDirectoryServiceParams): AirportDirectoryService {
  const airportDirectoryMarkers: google.maps.Marker[] = [];
  const airportDirectoryMarkerById = new Map<string, google.maps.Marker>();
  let wasVisible = false;

  const clearAirportDirectoryMarkers = () => {
    hideHoverLabel(map);
    for (const marker of airportDirectoryMarkers) {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    }
    airportDirectoryMarkers.length = 0;
    airportDirectoryMarkerById.clear();
  };

  // 다른 핀과 같은 장소 카드를 띄운다(코드·추천은 공항 선택 창에 있다)
  const openAirportInfoWindow = (airport: AirportDirectoryMapPoint, marker?: google.maps.Marker | null) => {
    const markerPosition = marker?.getPosition() ?? new google.maps.LatLng(airport.lat, airport.lng);
    infoWindow.setContent(buildPoiInfoContent({ placeId: airport.placeId }));
    infoWindow.setPosition(markerPosition);
    if (marker) {
      infoWindow.open({ map, anchor: marker });
      return;
    }
    infoWindow.open({ map });
  };

  const focus = (airport: AirportDirectoryFocusRequest) => {
    const marker = airportDirectoryMarkerById.get(airport.id);
    const markerPosition = marker?.getPosition() ?? new google.maps.LatLng(airport.lat, airport.lng);
    const currentZoom = map.getZoom() ?? 0;
    const viewportPadding = getOverlayAwareViewportPadding(map);
    const targetZoom = Math.max(currentZoom, 8);
    fitSinglePointWithPadding(map, markerPosition, viewportPadding, targetZoom);

    openAirportInfoWindow(airport, marker);
  };

  const render = (airports: AirportDirectoryMapPoint[], visible: boolean) => {
    clearAirportDirectoryMarkers();
    if (!visible) {
      wasVisible = false;
      return;
    }
    if (!wasVisible) {
      map.setZoom(AIRPORT_DIRECTORY_OPEN_ZOOM);
    }
    wasVisible = true;
    if (airports.length === 0) {
      return;
    }

    for (const airport of airports) {
      const defaultIcon = createAirportDirectoryMarkerIcon(airport.recommended);
      const hoverIcon = createAirportDirectoryMarkerIcon(airport.recommended, AIRPORT_DIRECTORY_MARKER_HOVER_SIZE);
      const marker = new google.maps.Marker({
        map,
        position: { lat: airport.lat, lng: airport.lng },
        title: `${airport.name} (${airport.code})`,
        icon: defaultIcon,
        zIndex: AIRPORT_DIRECTORY_MARKER_BASE_Z_INDEX
      });
      marker.addListener("mouseover", () => {
        marker.setIcon(hoverIcon);
        marker.setZIndex(AIRPORT_DIRECTORY_MARKER_HOVER_Z_INDEX);
      });
      marker.addListener("mouseout", () => {
        marker.setIcon(defaultIcon);
        marker.setZIndex(AIRPORT_DIRECTORY_MARKER_BASE_Z_INDEX);
      });
      attachHoverLabel(marker, map);
      airportDirectoryMarkerById.set(airport.id, marker);
      marker.addListener("click", () => {
        const airportCode = airport.code.trim();
        if (airportCode) {
          onSelectAirportFromMap?.(airportCode);
        }
        openAirportInfoWindow(airport, marker);
      });
      airportDirectoryMarkers.push(marker);
    }
  };

  const dispose = () => {
    clearAirportDirectoryMarkers();
  };

  return {
    render,
    focus,
    dispose
  };
}
