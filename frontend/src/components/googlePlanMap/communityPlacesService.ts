import { listCommunityPlaces } from "../../api";
import type { CommunityPlaceMarker } from "../../types";
import { fitSinglePointWithPadding, getOverlayAwareViewportPadding, getSearchViewportFromMap } from "./geometry";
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
  setSearchStatus: (value: string | null) => void;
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
  let markerHighlightTimerId: number | null = null;
  let highlightedMarker: google.maps.Marker | null = null;
  let hoveredMarker: google.maps.Marker | null = null;
  let communityAbortController: AbortController | null = null;
  let communityRequestSeq = 0;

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

  const clearCommunityMarkers = () => {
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
        map,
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
                    lng: place.lng,
                    imageUrl: place.image_url
                  });
                  infoWindow.close();
                }
              : null
        });
        infoWindow.setHeaderContent(null);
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
  };

  const focusPlace = (googlePlaceId: string) => {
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
                lng: place.lng,
                imageUrl: place.image_url
              });
              infoWindow.close();
            }
          : null
    });
    infoWindow.setHeaderContent(null);
    infoWindow.setContent(content);
    infoWindow.setPosition(markerPosition);
    infoWindow.open({ map, anchor: marker });
  };

  const searchCurrentView = async (): Promise<void> => {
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
        setSearchStatus("보이는 지도 영역에서 식당을 찾지 못했습니다.");
      } else {
        setSearchStatus(null);
      }
    } catch (err) {
      if (isDisposed() || controller.signal.aborted) {
        return;
      }
      console.error("Failed to load community place markers", err);
      setSearchStatus("식당 검색에 실패했습니다. 잠시 후 다시 시도해 주세요.");
    }
  };

  const dispose = () => {
    communityRequestSeq += 1;
    communityAbortController?.abort();
    clearCommunityMarkers();
  };

  return {
    searchCurrentView,
    focusPlace,
    dispose
  };
}

