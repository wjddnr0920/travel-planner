import { MarkerClusterer, type Cluster } from "@googlemaps/markerclusterer";

import { listCommunityPlaces } from "../../api";
import type { CommunityPlaceMarker } from "../../types";
import { CLUSTER_ONLY_ZOOM_THRESHOLD, ClusterOnlyWhenZoomedOutAlgorithm } from "./clusterAlgorithm";
import { estimateZoomToFitBounds, fitSinglePointWithPadding, getOverlayAwareViewportPadding, getSearchViewportFromMap } from "./geometry";
import { buildCommunityPlaceInfoContent } from "./infoContent";
import { createRestaurantMarkerIcon } from "./markerIcons";
import type { GooglePlanMapProps } from "./types";

const COMMUNITY_MARKER_BASE_SIZE = 38;
const COMMUNITY_MARKER_HOVER_SIZE = 42;
const COMMUNITY_MARKER_HIGHLIGHT_SIZE = 46;
const COMMUNITY_MARKER_BASE_Z_INDEX = 10;
const COMMUNITY_MARKER_HOVER_Z_INDEX = 30;
const COMMUNITY_MARKER_HIGHLIGHT_Z_INDEX = 40;

interface CreateCommunityPlacesServiceParams {
  map: google.maps.Map;
  infoWindow: google.maps.InfoWindow;
  getSelectedDayIndex: () => number | null;
  getOnAddPlaceFromMap: () => GooglePlanMapProps["onAddPlaceFromMap"];
  isDisposed: () => boolean;
  setSearchStatus: (value: string) => void;
  setHasSearchedPlaces: (value: boolean) => void;
  setIsPlaceListOpen: (value: boolean) => void;
  setSearchedPlaces: (places: CommunityPlaceMarker[]) => void;
  setActivePlaceId: (placeId: string | null) => void;
}

interface CommunityPlacesService {
  searchCurrentView: () => Promise<void>;
  focusPlace: (googlePlaceId: string) => void;
  dispose: () => void;
}

export function createCommunityPlacesService({
  map,
  infoWindow,
  getSelectedDayIndex,
  getOnAddPlaceFromMap,
  isDisposed,
  setSearchStatus,
  setHasSearchedPlaces,
  setIsPlaceListOpen,
  setSearchedPlaces,
  setActivePlaceId
}: CreateCommunityPlacesServiceParams): CommunityPlacesService {
  const communityMarkers: google.maps.Marker[] = [];
  const communityMarkerByPlaceId = new Map<string, google.maps.Marker>();
  const searchedPlaceById = new Map<string, CommunityPlaceMarker>();
  const clusterZoomTimerIds: number[] = [];
  let markerHighlightTimerId: number | null = null;
  let highlightedMarker: google.maps.Marker | null = null;
  let hoveredMarker: google.maps.Marker | null = null;
  let communityAbortController: AbortController | null = null;
  let communityRequestSeq = 0;

  const clearClusterZoomTimers = () => {
    for (const timerId of clusterZoomTimerIds) {
      window.clearTimeout(timerId);
    }
    clusterZoomTimerIds.length = 0;
  };

  const clearMarkerHighlight = () => {
    if (highlightedMarker) {
      if (highlightedMarker === hoveredMarker) {
        highlightedMarker.setIcon(createRestaurantMarkerIcon(COMMUNITY_MARKER_HOVER_SIZE));
        highlightedMarker.setZIndex(COMMUNITY_MARKER_HOVER_Z_INDEX);
      } else {
        highlightedMarker.setIcon(createRestaurantMarkerIcon(COMMUNITY_MARKER_BASE_SIZE));
        highlightedMarker.setZIndex(COMMUNITY_MARKER_BASE_Z_INDEX);
      }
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
    marker.setIcon(createRestaurantMarkerIcon(COMMUNITY_MARKER_HIGHLIGHT_SIZE));
    marker.setZIndex(COMMUNITY_MARKER_HIGHLIGHT_Z_INDEX);
    highlightedMarker = marker;
    markerHighlightTimerId = window.setTimeout(() => {
      clearMarkerHighlight();
      markerHighlightTimerId = null;
    }, 1200);
  };

  const setMarkerHover = (marker: google.maps.Marker) => {
    if (hoveredMarker === marker) {
      return;
    }
    if (hoveredMarker && hoveredMarker !== highlightedMarker) {
      hoveredMarker.setIcon(createRestaurantMarkerIcon(COMMUNITY_MARKER_BASE_SIZE));
      hoveredMarker.setZIndex(COMMUNITY_MARKER_BASE_Z_INDEX);
    }
    hoveredMarker = marker;
    if (marker === highlightedMarker) {
      return;
    }
    marker.setIcon(createRestaurantMarkerIcon(COMMUNITY_MARKER_HOVER_SIZE));
    marker.setZIndex(COMMUNITY_MARKER_HOVER_Z_INDEX);
  };

  const clearMarkerHover = (marker: google.maps.Marker) => {
    if (hoveredMarker !== marker) {
      return;
    }
    hoveredMarker = null;
    if (marker === highlightedMarker) {
      marker.setIcon(createRestaurantMarkerIcon(COMMUNITY_MARKER_HIGHLIGHT_SIZE));
      marker.setZIndex(COMMUNITY_MARKER_HIGHLIGHT_Z_INDEX);
      return;
    }
    marker.setIcon(createRestaurantMarkerIcon(COMMUNITY_MARKER_BASE_SIZE));
    marker.setZIndex(COMMUNITY_MARKER_BASE_Z_INDEX);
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

  const clusterer = new MarkerClusterer({
    map,
    algorithm: new ClusterOnlyWhenZoomedOutAlgorithm(CLUSTER_ONLY_ZOOM_THRESHOLD),
    onClusterClick: (_event, cluster, clickedMap) => {
      smoothZoomToCluster(cluster, clickedMap);
    }
  });

  const clearCommunityMarkers = () => {
    clusterer.clearMarkers();
    communityMarkerByPlaceId.clear();
    searchedPlaceById.clear();
    clearMarkerHighlightTimer();
    highlightedMarker = null;
    hoveredMarker = null;
    for (const marker of communityMarkers) {
      google.maps.event.clearInstanceListeners(marker);
      marker.setMap(null);
    }
    communityMarkers.length = 0;
  };

  const renderCommunityMarkers = (places: CommunityPlaceMarker[]) => {
    clearCommunityMarkers();

    for (const place of places) {
      searchedPlaceById.set(place.google_place_id, place);
      const marker = new google.maps.Marker({
        position: { lat: place.lat, lng: place.lng },
        title: place.display_name,
        icon: createRestaurantMarkerIcon(COMMUNITY_MARKER_BASE_SIZE),
        zIndex: COMMUNITY_MARKER_BASE_Z_INDEX
      });

      marker.addListener("mouseover", () => {
        setMarkerHover(marker);
      });

      marker.addListener("mouseout", () => {
        clearMarkerHover(marker);
      });

      marker.addListener("click", () => {
        setActivePlaceId(place.google_place_id);
        const currentSelectedDayIndex = getSelectedDayIndex();
        const onAddPlaceFromMap = getOnAddPlaceFromMap();
        const content = buildCommunityPlaceInfoContent({
          place,
          selectedDayIndex: currentSelectedDayIndex,
          onClickAdd:
            currentSelectedDayIndex !== null && onAddPlaceFromMap
              ? () => {
                  onAddPlaceFromMap({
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
    clusterer.addMarkers(communityMarkers);
  };

  const focusPlace = (googlePlaceId: string) => {
    const marker = communityMarkerByPlaceId.get(googlePlaceId);
    const place = searchedPlaceById.get(googlePlaceId);
    if (!marker || !place) {
      setSearchStatus("紐⑸줉怨?吏??留덉빱瑜??숆린?뷀븯??以묒엯?덈떎. ?좎떆 ???ㅼ떆 ?좏깮??二쇱꽭??");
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
    const currentSelectedDayIndex = getSelectedDayIndex();
    const onAddPlaceFromMap = getOnAddPlaceFromMap();
    const content = buildCommunityPlaceInfoContent({
      place,
      selectedDayIndex: currentSelectedDayIndex,
      onClickAdd:
        currentSelectedDayIndex !== null && onAddPlaceFromMap
          ? () => {
              onAddPlaceFromMap({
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

  const searchCurrentView = async (): Promise<void> => {
    const viewportPadding = getOverlayAwareViewportPadding(map);
    const viewport = getSearchViewportFromMap(map, viewportPadding);
    if (!viewport) {
      setSearchStatus("吏?꾧? ?꾩쭅 以鍮꾨릺吏 ?딆븯?듬땲?? ?좎떆 ???ㅼ떆 ?쒕룄??二쇱꽭??");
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
    setSearchStatus("?앸떦 寃??以?..");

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
      if (isDisposed() || requestSeq !== communityRequestSeq) {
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
        setSearchStatus("蹂댁씠??吏???곸뿭?먯꽌 ?앸떦??李얠? 紐삵뻽?듬땲??");
      } else {
        setSearchStatus(null);
      }
    } catch (err) {
      if (isDisposed() || controller.signal.aborted) {
        return;
      }
      console.error("Failed to load community place markers", err);
      setSearchStatus("?앸떦 寃?됱뿉 ?ㅽ뙣?덉뒿?덈떎. ?좎떆 ???ㅼ떆 ?쒕룄??二쇱꽭??");
    }
  };

  const dispose = () => {
    communityRequestSeq += 1;
    communityAbortController?.abort();
    clearClusterZoomTimers();
    clearCommunityMarkers();
  };

  return {
    searchCurrentView,
    focusPlace,
    dispose
  };
}

