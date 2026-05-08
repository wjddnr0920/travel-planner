import { CLUSTER_ONLY_ZOOM_THRESHOLD } from "./clusterAlgorithm";
import { fitSinglePointWithPadding, getOverlayAwareViewportPadding } from "./geometry";
import { buildAirportInfoContent } from "./infoContent";
import { createAirportDirectoryMarkerIcon } from "./markerIcons";
import type { AirportDirectoryFocusRequest, AirportDirectoryMapPoint } from "./types";

interface CreateAirportDirectoryServiceParams {
  map: google.maps.Map;
  infoWindow: google.maps.InfoWindow;
}

interface AirportDirectoryService {
  render: (airports: AirportDirectoryMapPoint[], visible: boolean) => void;
  focus: (airport: AirportDirectoryFocusRequest) => void;
  dispose: () => void;
}

export function createAirportDirectoryService({
  map,
  infoWindow
}: CreateAirportDirectoryServiceParams): AirportDirectoryService {
  const airportDirectoryMarkers: google.maps.Marker[] = [];
  const airportDirectoryMarkerById = new Map<string, google.maps.Marker>();

  const clearAirportDirectoryMarkers = () => {
    for (const marker of airportDirectoryMarkers) {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    }
    airportDirectoryMarkers.length = 0;
    airportDirectoryMarkerById.clear();
  };

  const focus = (airport: AirportDirectoryFocusRequest) => {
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

  const render = (airports: AirportDirectoryMapPoint[], visible: boolean) => {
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
        focus({
          requestId: 0,
          ...airport
        });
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

