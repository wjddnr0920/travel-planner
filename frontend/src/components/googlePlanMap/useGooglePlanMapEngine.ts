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
  GooglePlanMapProps,
  SelectedHotelMapPoint
} from "./types";

type SyncRouteMarkersFn = (points: PlanRoutePoint[], fallback: string, shouldFit: boolean) => void;
type SyncAirportDirectoryMarkersFn = (airports: AirportDirectoryMapPoint[], visible: boolean) => void;
type SyncSelectedHotelMarkerFn = (hotel: SelectedHotelMapPoint | null) => void;
type FocusCommunityPlaceFn = (googlePlaceId: string) => void;
type FocusAirportDirectoryFn = (airport: AirportDirectoryFocusRequest) => void;
type FocusSelectedHotelFn = (hotel: FocusedHotelRequest) => void;

const HOTEL_PLACE_TYPES = new Set([
  "bed_and_breakfast",
  "guest_house",
  "hostel",
  "hotel",
  "inn",
  "japanese_inn",
  "lodging",
  "motel",
  "resort_hotel"
]);

interface UseGooglePlanMapEngineParams {
  mapRef: RefObject<HTMLDivElement | null>;
  apiKey: string | undefined;
  points: PlanRoutePoint[];
  fallbackQuery: string;
  routeFitRequestId: number;
  airportDirectoryPoints: AirportDirectoryMapPoint[];
  showAirportDirectory: boolean;
  focusedAirport: AirportDirectoryFocusRequest | null;
  selectedHotelPoint: SelectedHotelMapPoint | null;
  focusedHotel: FocusedHotelRequest | null;
  selectedDayIndex: number | null;
  onAddPlaceFromMap?: GooglePlanMapProps["onAddPlaceFromMap"];
  onSelectHotelFromMap?: GooglePlanMapProps["onSelectHotelFromMap"];
  onSelectAirportFromMap?: GooglePlanMapProps["onSelectAirportFromMap"];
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
  selectedHotelPoint,
  focusedHotel,
  selectedDayIndex,
  onAddPlaceFromMap,
  onSelectHotelFromMap,
  onSelectAirportFromMap,
  setError,
  setSearchStatus,
  setHasSearchedPlaces,
  setIsPlaceListOpen,
  setSearchedPlaces,
  setActivePlaceId
}: UseGooglePlanMapEngineParams): UseGooglePlanMapEngineResult {
  const selectedDayIndexRef = useRef<number | null>(selectedDayIndex);
  const pointsRef = useRef<PlanRoutePoint[]>(points);
  const fallbackQueryRef = useRef<string>(fallbackQuery);
  const focusedAirportRef = useRef<AirportDirectoryFocusRequest | null>(focusedAirport);
  const focusedHotelRef = useRef<FocusedHotelRequest | null>(focusedHotel);
  const selectedHotelPointRef = useRef<SelectedHotelMapPoint | null>(selectedHotelPoint);
  const airportDirectoryPointsRef = useRef<AirportDirectoryMapPoint[]>(airportDirectoryPoints);
  const showAirportDirectoryRef = useRef<boolean>(showAirportDirectory);
  const searchCommunityPlacesRef = useRef<(() => void) | null>(null);
  const focusCommunityPlaceRef = useRef<FocusCommunityPlaceFn | null>(null);
  const focusAirportDirectoryRef = useRef<FocusAirportDirectoryFn | null>(null);
  const focusSelectedHotelRef = useRef<FocusSelectedHotelFn | null>(null);
  const syncRouteMarkersRef = useRef<SyncRouteMarkersFn | null>(null);
  const syncAirportDirectoryMarkersRef = useRef<SyncAirportDirectoryMarkersFn | null>(null);
  const syncSelectedHotelMarkerRef = useRef<SyncSelectedHotelMarkerFn | null>(null);
  const onAddPlaceFromMapRef = useRef<GooglePlanMapProps["onAddPlaceFromMap"]>(onAddPlaceFromMap);
  const onSelectHotelFromMapRef = useRef<GooglePlanMapProps["onSelectHotelFromMap"]>(onSelectHotelFromMap);
  const onSelectAirportFromMapRef = useRef<GooglePlanMapProps["onSelectAirportFromMap"]>(onSelectAirportFromMap);

  useEffect(() => {
    selectedDayIndexRef.current = selectedDayIndex;
  }, [selectedDayIndex]);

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
    focusedAirportRef.current = focusedAirport;
    if (!focusedAirport) {
      return;
    }
    focusAirportDirectoryRef.current?.(focusedAirport);
  }, [focusedAirport]);

  useEffect(() => {
    selectedHotelPointRef.current = selectedHotelPoint;
    syncSelectedHotelMarkerRef.current?.(selectedHotelPoint);
  }, [selectedHotelPoint]);

  useEffect(() => {
    focusedHotelRef.current = focusedHotel;
    if (!focusedHotel) {
      return;
    }
    focusSelectedHotelRef.current?.(focusedHotel);
  }, [focusedHotel]);

  useEffect(() => {
    onAddPlaceFromMapRef.current = onAddPlaceFromMap;
  }, [onAddPlaceFromMap]);

  useEffect(() => {
    onSelectHotelFromMapRef.current = onSelectHotelFromMap;
  }, [onSelectHotelFromMap]);

  useEffect(() => {
    onSelectAirportFromMapRef.current = onSelectAirportFromMap;
  }, [onSelectAirportFromMap]);

  useEffect(() => {
    syncRouteMarkersRef.current?.(points, fallbackQuery, false);
  }, [points, fallbackQuery]);

  useEffect(() => {
    syncRouteMarkersRef.current?.(pointsRef.current, fallbackQueryRef.current, true);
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
    syncSelectedHotelMarkerRef.current = null;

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
        maxWidth: 360
      });

      const routeService = createRouteMarkerService({
        map,
        infoWindow,
        getSelectedDayIndex: () => selectedDayIndexRef.current,
        getOnAddPlaceFromMap: () => onAddPlaceFromMapRef.current,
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
        getSelectedDayIndex: () => selectedDayIndexRef.current,
        getOnAddPlaceFromMap: () => onAddPlaceFromMapRef.current,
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
      let selectedHotelMarker: google.maps.Marker | null = null;

      const clearSelectedHotelMarker = () => {
        if (!selectedHotelMarker) {
          return;
        }
        google.maps.event.clearInstanceListeners(selectedHotelMarker);
        selectedHotelMarker.setMap(null);
        selectedHotelMarker = null;
      };

      const buildSelectedHotelContent = (hotel: { placeId: string; placeName: string; lat: number; lng: number }) => {
        const onSelectHotelFromMapCurrent = onSelectHotelFromMapRef.current;
        return buildPoiInfoContent({
          placeId: hotel.placeId,
          placeName: hotel.placeName,
          selectedDayIndex: null,
          actionButtonLabel: "숙소 추가하기",
          actionAriaLabel: `${hotel.placeName} 숙소로 추가`,
          requiresSelectedDayForAction: false,
          onClickAdd:
            onSelectHotelFromMapCurrent
              ? () => {
                  onSelectHotelFromMapCurrent({
                    placeName: hotel.placeName,
                    placeId: hotel.placeId,
                    lat: hotel.lat,
                    lng: hotel.lng
                  });
                  infoWindow.close();
                }
              : null
        });
      };

      const syncSelectedHotelMarker = (hotel: SelectedHotelMapPoint | null) => {
        clearSelectedHotelMarker();
        if (!hotel) {
          return;
        }

        const marker = new google.maps.Marker({
          map,
          position: { lat: hotel.lat, lng: hotel.lng },
          title: hotel.placeName,
          icon: selectedHotelDefaultIcon,
          zIndex: selectedHotelBaseZIndex
        });

        marker.addListener("mouseover", () => {
          marker.setIcon(selectedHotelHoverIcon);
          marker.setZIndex(selectedHotelHoverZIndex);
        });
        marker.addListener("mouseout", () => {
          marker.setIcon(selectedHotelDefaultIcon);
          marker.setZIndex(selectedHotelBaseZIndex);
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

        selectedHotelMarker = marker;
      };

      const focusSelectedHotel = (hotel: FocusedHotelRequest) => {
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

      const placesService = new google.maps.places.PlacesService(map);
      const isHotelPlace = (place: google.maps.places.PlaceResult) =>
        place.types?.some((type) => HOTEL_PLACE_TYPES.has(type)) ?? false;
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
            fields: ["name", "geometry", "types"]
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
            const onAddPlaceFromMapCurrent = onAddPlaceFromMapRef.current;
            const onSelectHotelFromMapCurrent = onSelectHotelFromMapRef.current;
            const shouldSelectAsHotel = isHotelPlace(place);
            const content = buildPoiInfoContent({
              placeId,
              placeName: placeName || "Unknown place",
              selectedDayIndex: shouldSelectAsHotel ? null : currentSelectedDayIndex,
              actionButtonLabel: shouldSelectAsHotel ? "숙소 추가하기" : undefined,
              actionAriaLabel: shouldSelectAsHotel && placeName ? `${placeName} 숙소로 추가` : undefined,
              requiresSelectedDayForAction: !shouldSelectAsHotel,
              onClickAdd:
                shouldSelectAsHotel && placeName && onSelectHotelFromMapCurrent
                  ? () => {
                      onSelectHotelFromMapCurrent({
                        placeName,
                        placeId,
                        lat: typeof lat === "number" ? lat : undefined,
                        lng: typeof lng === "number" ? lng : undefined
                      });
                      infoWindow.close();
                    }
                  : placeName && currentSelectedDayIndex !== null && onAddPlaceFromMapCurrent
                  ? () => {
                      onAddPlaceFromMapCurrent({
                        placeName,
                        placeId,
                        lat: typeof lat === "number" ? lat : undefined,
                        lng: typeof lng === "number" ? lng : undefined
                      });
                      infoWindow.close();
                    }
                  : null
            });

            infoWindow.setHeaderContent(null);
            infoWindow.setContent(content);

            if (position) {
              infoWindow.setPosition(position);
            }
            infoWindow.open({ map });
          }
        );
      });

      syncRouteMarkersRef.current = (routePoints, nextFallbackQuery, shouldFit) => {
        void routeService.sync(routePoints, nextFallbackQuery, shouldFit);
      };
      syncAirportDirectoryMarkersRef.current = (airports, visible) => {
        airportDirectoryService.render(airports, visible);
      };
      focusAirportDirectoryRef.current = (airport) => {
        airportDirectoryService.focus(airport);
      };
      syncSelectedHotelMarkerRef.current = (hotel) => {
        syncSelectedHotelMarker(hotel);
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

      void routeService.sync(pointsRef.current, fallbackQueryRef.current, true);
      airportDirectoryService.render(airportDirectoryPointsRef.current, showAirportDirectoryRef.current);
      syncSelectedHotelMarker(selectedHotelPointRef.current);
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
        syncSelectedHotelMarkerRef.current = null;
        communityService.dispose();
        routeService.dispose();
        airportDirectoryService.dispose();
        clearSelectedHotelMarker();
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
      syncSelectedHotelMarkerRef.current = null;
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
