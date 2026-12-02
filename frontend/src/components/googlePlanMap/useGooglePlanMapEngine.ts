import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";

import { getGoogleMapsLoader } from "../../lib/googleMapsLoader";
import type { CommunityPlaceMarker, PlanRoutePoint } from "../../types";
import { createAirportDirectoryService } from "./airportDirectoryService";
import { createCommunityPlacesService } from "./communityPlacesService";
import { fitSinglePointWithPadding, getOverlayAwareViewportPadding } from "./geometry";
import { buildPoiInfoContent } from "./infoContent";
import { createSelectedHotelMarkerIcon } from "./markerIcons";
import { createRouteMarkerService } from "./routeMarkerService";
import type {
  AirportDirectoryFocusRequest,
  AirportDirectoryMapPoint,
  FocusedHotelRequest,
  MapItineraryDayOption,
  MapPlaceSelection,
  SelectedHotelMapPoint
} from "./types";

type SyncRouteMarkersFn = (points: PlanRoutePoint[], fallback: string, shouldFit: boolean, animate: boolean) => void;
type SyncAirportDirectoryMarkersFn = (airports: AirportDirectoryMapPoint[], visible: boolean) => void;
type SyncSelectedHotelMarkersFn = (hotels: SelectedHotelMapPoint[]) => void;
type FocusCommunityPlaceFn = (googlePlaceId: string) => void;
type FocusAirportDirectoryFn = (airport: AirportDirectoryFocusRequest) => void;
type FocusSelectedHotelFn = (hotel: FocusedHotelRequest) => void;
type AddPlaceToDayFromMapFn = (dayIndex: number, place: MapPlaceSelection) => void;

function extractLatLng(location: google.maps.LatLng | google.maps.LatLngLiteral | null | undefined): {
  lat?: number;
  lng?: number;
} {
  if (!location) {
    return {};
  }

  const lat =
    typeof (location as google.maps.LatLng).lat === "function"
      ? (location as google.maps.LatLng).lat()
      : (location as google.maps.LatLngLiteral).lat;
  const lng =
    typeof (location as google.maps.LatLng).lng === "function"
      ? (location as google.maps.LatLng).lng()
      : (location as google.maps.LatLngLiteral).lng;

  return {
    lat: typeof lat === "number" ? lat : undefined,
    lng: typeof lng === "number" ? lng : undefined
  };
}

async function fetchMapPlaceSelection(
  placeId: string,
  fallbackPosition: google.maps.LatLng | null | undefined
): Promise<MapPlaceSelection | null> {
  try {
    const normalizedPlaceId = placeId.trim();
    if (!normalizedPlaceId) {
      return null;
    }

    const { Place } = (await google.maps.importLibrary("places")) as google.maps.PlacesLibrary;
    const place = new Place({
      id: normalizedPlaceId,
      requestedLanguage: "ko"
    });
    const { place: fetchedPlace } = await place.fetchFields({
      fields: ["displayName", "formattedAddress", "location", "photos"]
    });

    const placeName = (fetchedPlace.displayName ?? "").trim();
    if (!placeName) {
      return null;
    }

    const location = fetchedPlace.location ?? fallbackPosition;
    const { lat, lng } = extractLatLng(location);
    const imageUrl = fetchedPlace.photos?.[0]?.getURI({ maxWidth: 900, maxHeight: 700 }) ?? null;

    return {
      placeName,
      placeId: normalizedPlaceId,
      lat,
      lng,
      address: (fetchedPlace.formattedAddress ?? "").trim() || undefined,
      imageUrl
    };
  } catch {
    return null;
  }
}

interface UseGooglePlanMapEngineParams {
  mapRef: RefObject<HTMLDivElement | null>;
  apiKey: string | undefined;
  points: PlanRoutePoint[];
  fallbackQuery: string;
  routeFitRequestId: number;
  airportDirectoryPoints: AirportDirectoryMapPoint[];
  showAirportDirectory: boolean;
  focusedAirport: AirportDirectoryFocusRequest | null;
  selectedHotelPoints: SelectedHotelMapPoint[];
  focusedHotel: FocusedHotelRequest | null;
  itineraryDayOptions: MapItineraryDayOption[];
  onAddPlaceToDayFromMap?: AddPlaceToDayFromMapFn;
  onSelectAirportFromMap?: (airportCode: string) => void;
  setError: Dispatch<SetStateAction<string | null>>;
  setSearchStatus: Dispatch<SetStateAction<string | null>>;
  setHasSearchedPlaces: Dispatch<SetStateAction<boolean>>;
  setIsPlaceListOpen: Dispatch<SetStateAction<boolean>>;
  setSearchedPlaces: Dispatch<SetStateAction<CommunityPlaceMarker[]>>;
  setActivePlaceId: Dispatch<SetStateAction<string | null>>;
}

interface UseGooglePlanMapEngineResult {
  searchCommunityPlaces: () => void;
  focusCommunityPlace: (googlePlaceId: string) => void;
}

export function useGooglePlanMapEngine({
  mapRef,
  apiKey,
  points,
  fallbackQuery,
  routeFitRequestId,
  airportDirectoryPoints,
  showAirportDirectory,
  focusedAirport,
  selectedHotelPoints,
  focusedHotel,
  itineraryDayOptions,
  onAddPlaceToDayFromMap,
  onSelectAirportFromMap,
  setError,
  setSearchStatus,
  setHasSearchedPlaces,
  setIsPlaceListOpen,
  setSearchedPlaces,
  setActivePlaceId
}: UseGooglePlanMapEngineParams): UseGooglePlanMapEngineResult {
  const pointsRef = useRef<PlanRoutePoint[]>(points);
  const fallbackQueryRef = useRef<string>(fallbackQuery);
  const focusedAirportRef = useRef<AirportDirectoryFocusRequest | null>(focusedAirport);
  const focusedHotelRef = useRef<FocusedHotelRequest | null>(focusedHotel);
  const selectedHotelPointsRef = useRef<SelectedHotelMapPoint[]>(selectedHotelPoints);
  const airportDirectoryPointsRef = useRef<AirportDirectoryMapPoint[]>(airportDirectoryPoints);
  const showAirportDirectoryRef = useRef<boolean>(showAirportDirectory);
  const itineraryDayOptionsRef = useRef<MapItineraryDayOption[]>(itineraryDayOptions);
  const searchCommunityPlacesRef = useRef<(() => void) | null>(null);
  const focusCommunityPlaceRef = useRef<FocusCommunityPlaceFn | null>(null);
  const focusAirportDirectoryRef = useRef<FocusAirportDirectoryFn | null>(null);
  const focusSelectedHotelRef = useRef<FocusSelectedHotelFn | null>(null);
  const syncRouteMarkersRef = useRef<SyncRouteMarkersFn | null>(null);
  const syncAirportDirectoryMarkersRef = useRef<SyncAirportDirectoryMarkersFn | null>(null);
  const syncSelectedHotelMarkersRef = useRef<SyncSelectedHotelMarkersFn | null>(null);
  const onAddPlaceToDayFromMapRef = useRef<typeof onAddPlaceToDayFromMap>(onAddPlaceToDayFromMap);
  const onSelectAirportFromMapRef = useRef<typeof onSelectAirportFromMap>(onSelectAirportFromMap);

  useEffect(() => {
    pointsRef.current = points;
  }, [points]);

  useEffect(() => {
    fallbackQueryRef.current = fallbackQuery;
  }, [fallbackQuery]);

  useEffect(() => {
    airportDirectoryPointsRef.current = airportDirectoryPoints;
  }, [airportDirectoryPoints]);

  useEffect(() => {
    showAirportDirectoryRef.current = showAirportDirectory;
  }, [showAirportDirectory]);

  useEffect(() => {
    itineraryDayOptionsRef.current = itineraryDayOptions;
  }, [itineraryDayOptions]);

  useEffect(() => {
    focusedAirportRef.current = focusedAirport;
    if (!focusedAirport) {
      return;
    }
    focusAirportDirectoryRef.current?.(focusedAirport);
  }, [focusedAirport]);

  useEffect(() => {
    selectedHotelPointsRef.current = selectedHotelPoints;
    syncSelectedHotelMarkersRef.current?.(selectedHotelPoints);
  }, [selectedHotelPoints]);

  useEffect(() => {
    focusedHotelRef.current = focusedHotel;
    if (!focusedHotel) {
      return;
    }
    focusSelectedHotelRef.current?.(focusedHotel);
  }, [focusedHotel]);

  useEffect(() => {
    onSelectAirportFromMapRef.current = onSelectAirportFromMap;
  }, [onSelectAirportFromMap]);

  useEffect(() => {
    onAddPlaceToDayFromMapRef.current = onAddPlaceToDayFromMap;
  }, [onAddPlaceToDayFromMap]);

  useEffect(() => {
    syncRouteMarkersRef.current?.(points, fallbackQuery, false, false);
  }, [points, fallbackQuery]);

  // 맞추기 요청(일차 고르기, 전체 위치 보기)은 지금 보던 곳에서 부드럽게 옮긴다
  useEffect(() => {
    syncRouteMarkersRef.current?.(pointsRef.current, fallbackQueryRef.current, true, true);
  }, [routeFitRequestId]);

  useEffect(() => {
    syncAirportDirectoryMarkersRef.current?.(airportDirectoryPoints, showAirportDirectory);
  }, [airportDirectoryPoints, showAirportDirectory]);

  useEffect(() => {
    let disposed = false;
    searchCommunityPlacesRef.current = null;
    focusCommunityPlaceRef.current = null;
    focusAirportDirectoryRef.current = null;
    focusSelectedHotelRef.current = null;
    syncRouteMarkersRef.current = null;
    syncAirportDirectoryMarkersRef.current = null;
    syncSelectedHotelMarkersRef.current = null;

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

      const infoWindow = new google.maps.InfoWindow({
        maxWidth: 520,
        headerDisabled: true
      });

      const routeService = createRouteMarkerService({
        map,
        infoWindow,
        getItineraryDayOptions: () => itineraryDayOptionsRef.current,
        getOnAddPlaceToDayFromMap: () => onAddPlaceToDayFromMapRef.current,
        isDisposed: () => disposed
      });

      const airportDirectoryService = createAirportDirectoryService({
        map,
        infoWindow,
        onSelectAirportFromMap: (airportCode) => {
          onSelectAirportFromMapRef.current?.(airportCode);
        }
      });

      const communityService = createCommunityPlacesService({
        map,
        infoWindow,
        getItineraryDayOptions: () => itineraryDayOptionsRef.current,
        getOnAddPlaceToDayFromMap: () => onAddPlaceToDayFromMapRef.current,
        isDisposed: () => disposed,
        setSearchStatus: (value) => setSearchStatus(value),
        setHasSearchedPlaces: (value) => setHasSearchedPlaces(value),
        setIsPlaceListOpen: (value) => setIsPlaceListOpen(value),
        setSearchedPlaces: (places) => setSearchedPlaces(places),
        setActivePlaceId: (placeId) => setActivePlaceId(placeId)
      });

      const selectedHotelDefaultIcon = createSelectedHotelMarkerIcon();
      const selectedHotelHoverIcon = createSelectedHotelMarkerIcon(38);
      const selectedHotelBaseZIndex = 26;
      const selectedHotelHoverZIndex = 36;
      const selectedHotelMarkers = new Map<string, google.maps.Marker>();

      const clearSelectedHotelMarkers = () => {
        for (const marker of selectedHotelMarkers.values()) {
          google.maps.event.clearInstanceListeners(marker);
          marker.setMap(null);
        }
        selectedHotelMarkers.clear();
      };

      const buildSelectedHotelContent = (hotel: { placeId: string }) => {
        return buildPoiInfoContent({
          placeId: hotel.placeId,
          variant: "hotel"
        });
      };

      const syncSelectedHotelMarkers = (hotels: SelectedHotelMapPoint[]) => {
        clearSelectedHotelMarkers();

        hotels.forEach((hotel, index) => {
          const placeId = hotel.placeId.trim();
          if (!placeId || selectedHotelMarkers.has(placeId)) {
            return;
          }

          const defaultZIndex = selectedHotelBaseZIndex + index;
          const hoverZIndex = selectedHotelHoverZIndex + index;
          const marker = new google.maps.Marker({
            map,
            position: { lat: hotel.lat, lng: hotel.lng },
            title: hotel.placeName,
            icon: selectedHotelDefaultIcon,
            zIndex: defaultZIndex
          });

          marker.addListener("mouseover", () => {
            marker.setIcon(selectedHotelHoverIcon);
            marker.setZIndex(hoverZIndex);
          });
          marker.addListener("mouseout", () => {
            marker.setIcon(selectedHotelDefaultIcon);
            marker.setZIndex(defaultZIndex);
          });
          marker.addListener("click", () => {
            const markerPosition = marker.getPosition();
            infoWindow.setHeaderContent(null);
            infoWindow.setContent(buildSelectedHotelContent(hotel));
            if (markerPosition) {
              infoWindow.setPosition(markerPosition);
            }
            infoWindow.open({ map, anchor: marker });
          });

          selectedHotelMarkers.set(placeId, marker);
        });
      };

      const focusSelectedHotel = (hotel: FocusedHotelRequest) => {
        const selectedHotelMarker = selectedHotelMarkers.get(hotel.placeId.trim()) ?? null;
        const markerPosition = selectedHotelMarker?.getPosition() ?? new google.maps.LatLng(hotel.lat, hotel.lng);
        const currentZoom = map.getZoom() ?? 0;
        const targetZoom = currentZoom > 0 ? Math.max(currentZoom, 13) : 13;
        const viewportPadding = getOverlayAwareViewportPadding(map);
        fitSinglePointWithPadding(map, markerPosition, viewportPadding, targetZoom);
        infoWindow.setHeaderContent(null);
        infoWindow.setContent(buildSelectedHotelContent(hotel));
        infoWindow.setPosition(markerPosition);
        if (selectedHotelMarker) {
          infoWindow.open({ map, anchor: selectedHotelMarker });
          return;
        }
        infoWindow.open({ map });
      };

      const clickListener = map.addListener("click", (event: google.maps.MapMouseEvent) => {
        const iconEvent = event as google.maps.IconMouseEvent;
        const placeId = iconEvent.placeId;
        if (!placeId) {
          infoWindow.close();
          return;
        }

        iconEvent.stop();
        const guideActions = onAddPlaceToDayFromMapRef.current
          ? itineraryDayOptionsRef.current.map((day) => ({
              label: day.label,
              onSelect: async () => {
                setSearchStatus("장소 정보를 불러오는 중...");
                const selection = await fetchMapPlaceSelection(placeId, iconEvent.latLng);
                if (!selection) {
                  setSearchStatus("장소 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
                  return;
                }
                onAddPlaceToDayFromMapRef.current?.(day.dayIndex, selection);
                setSearchStatus(null);
                infoWindow.close();
              }
            }))
          : [];
        const content = buildPoiInfoContent({ placeId, guideActions });

        infoWindow.setHeaderContent(null);
        infoWindow.setContent(content);

        if (iconEvent.latLng) {
          infoWindow.setPosition(iconEvent.latLng);
        }
        infoWindow.open({ map });
      });

      syncRouteMarkersRef.current = (routePoints, nextFallbackQuery, shouldFit, animate) => {
        void routeService.sync(routePoints, nextFallbackQuery, shouldFit, animate);
      };
      syncAirportDirectoryMarkersRef.current = (airports, visible) => {
        airportDirectoryService.render(airports, visible);
      };
      focusAirportDirectoryRef.current = (airport) => {
        airportDirectoryService.focus(airport);
      };
      syncSelectedHotelMarkersRef.current = (hotels) => {
        syncSelectedHotelMarkers(hotels);
      };
      focusSelectedHotelRef.current = (hotel) => {
        focusSelectedHotel(hotel);
      };
      focusCommunityPlaceRef.current = (googlePlaceId: string) => {
        communityService.focusPlace(googlePlaceId);
      };
      searchCommunityPlacesRef.current = () => {
        void communityService.searchCurrentView();
      };
      setSearchStatus("지도를 이동한 뒤 '식당 보기' 버튼을 눌러 주세요.");

      // 지도를 처음 열 때는 기본 위치에서 날아오지 않도록 바로 맞춘다
      void routeService.sync(pointsRef.current, fallbackQueryRef.current, true, false);
      airportDirectoryService.render(airportDirectoryPointsRef.current, showAirportDirectoryRef.current);
      syncSelectedHotelMarkers(selectedHotelPointsRef.current);
      if (focusedAirportRef.current) {
        airportDirectoryService.focus(focusedAirportRef.current);
      }
      if (focusedHotelRef.current) {
        focusSelectedHotel(focusedHotelRef.current);
      }

      return () => {
        searchCommunityPlacesRef.current = null;
        focusCommunityPlaceRef.current = null;
        focusAirportDirectoryRef.current = null;
        focusSelectedHotelRef.current = null;
        syncRouteMarkersRef.current = null;
        syncAirportDirectoryMarkersRef.current = null;
        syncSelectedHotelMarkersRef.current = null;
        communityService.dispose();
        routeService.dispose();
        airportDirectoryService.dispose();
        clearSelectedHotelMarkers();
        clickListener.remove();
        infoWindow.close();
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
      focusSelectedHotelRef.current = null;
      syncRouteMarkersRef.current = null;
      syncAirportDirectoryMarkersRef.current = null;
      syncSelectedHotelMarkersRef.current = null;
      if (detachMapListeners) {
        detachMapListeners();
      }
    };
  }, [
    apiKey,
    mapRef,
    setActivePlaceId,
    setError,
    setHasSearchedPlaces,
    setIsPlaceListOpen,
    setSearchStatus,
    setSearchedPlaces
  ]);

  const searchCommunityPlaces = useCallback(() => {
    searchCommunityPlacesRef.current?.();
  }, []);

  const focusCommunityPlace = useCallback((googlePlaceId: string) => {
    focusCommunityPlaceRef.current?.(googlePlaceId);
  }, []);

  return {
    searchCommunityPlaces,
    focusCommunityPlace
  };
}
