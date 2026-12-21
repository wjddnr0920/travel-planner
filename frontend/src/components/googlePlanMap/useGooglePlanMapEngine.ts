import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";

import { getGoogleMapsLoader, MAP_KEY_MISSING_ERROR, MAP_LOAD_ERROR } from "../../lib/googleMapsLoader";
import { isLodging } from "../../lib/mapSearch";
import { fetchPlaceById } from "../../lib/selectedPlace";
import type { PlanRoutePoint } from "../../types";
import { createAirportDirectoryService } from "./airportDirectoryService";
import { fitSinglePointWithPadding, getOverlayAwareViewportPadding, getVisibleBounds } from "./geometry";
import { buildPoiInfoContent, loadedLocation } from "./infoContent";
import { attachHoverLabel, hideHoverLabel } from "./markerHoverLabel";
import { createSelectedHotelMarkerIcon } from "./markerIcons";
import { buildPickCard } from "./pickCard";
import { createRestaurantCandidateService } from "./restaurantCandidateService";
import { createRestaurantOverlayService } from "./restaurantOverlayService";
import { createRouteMarkerService } from "./routeMarkerService";
import type {
  AirportDirectoryFocusRequest,
  AirportDirectoryMapPoint,
  FocusedHotelRequest,
  ItineraryFoodBadge,
  MapAnchorPicks,
  MapItineraryDayOption,
  MapPlaceSelection,
  MapReady,
  MapRestaurantPoint,
  RestaurantCandidateMapPoint,
  RestaurantFocusRequest,
  RestaurantSearchArea,
  SelectedHotelMapPoint
} from "./types";

type SyncRouteMarkersFn = (points: PlanRoutePoint[], fallback: string, shouldFit: boolean) => void;
type SyncAirportDirectoryMarkersFn = (airports: AirportDirectoryMapPoint[], visible: boolean) => void;
type SyncSelectedHotelMarkersFn = (hotels: SelectedHotelMapPoint[]) => void;
type SyncRestaurantCandidatesFn = (candidates: RestaurantCandidateMapPoint[], area: RestaurantSearchArea | null) => void;
type FocusAirportDirectoryFn = (airport: AirportDirectoryFocusRequest) => void;
type FocusSelectedHotelFn = (hotel: FocusedHotelRequest) => void;
type FocusRestaurantFn = (request: RestaurantFocusRequest) => void;
type HoverRestaurantFn = (restaurantId: string | null) => void;
type HighlightRouteMarkerFn = (placeId: string | null) => void;
type SyncOverlayRestaurantsFn = (restaurants: MapRestaurantPoint[]) => void;
type SelectOverlayRestaurantFn = (restaurantId: string | null) => void;
type BadgeItineraryFoodsFn = (badges: ItineraryFoodBadge[]) => void;
type AddPlaceToDayFromMapFn = (dayIndex: number, place: MapPlaceSelection, asVisit: boolean) => void;

interface UseGooglePlanMapEngineParams {
  mapRef: RefObject<HTMLDivElement | null>;
  apiKey: string | undefined;
  points: PlanRoutePoint[];
  fallbackQuery: string;
  routeFitRequestId: number;
  highlightedPlaceId: string | null;
  airportDirectoryPoints: AirportDirectoryMapPoint[];
  showAirportDirectory: boolean;
  focusedAirport: AirportDirectoryFocusRequest | null;
  selectedHotelPoints: SelectedHotelMapPoint[];
  focusedHotel: FocusedHotelRequest | null;
  itineraryDayOptions: MapItineraryDayOption[];
  onAddPlaceToDayFromMap?: AddPlaceToDayFromMapFn;
  anchorPicks?: MapAnchorPicks;
  onSelectAirportFromMap?: (airportCode: string) => void;
  restaurantCandidatePoints: RestaurantCandidateMapPoint[];
  restaurantSearchArea: RestaurantSearchArea | null;
  focusedRestaurant: RestaurantFocusRequest | null;
  hoveredRestaurantId: string | null;
  onSelectRestaurantFromMap?: (restaurantId: string) => void;
  overlayRestaurants: MapRestaurantPoint[];
  selectedOverlayRestaurantId: string | null;
  onSelectOverlayRestaurant?: (restaurantId: string) => void;
  itineraryFoodBadges: ItineraryFoodBadge[];
  onViewportChange?: (area: google.maps.LatLngBoundsLiteral) => void;
  onMapReady?: (ready: MapReady | null) => void;
  setError: Dispatch<SetStateAction<string | null>>;
}

export function useGooglePlanMapEngine({
  mapRef,
  apiKey,
  points,
  fallbackQuery,
  routeFitRequestId,
  highlightedPlaceId,
  airportDirectoryPoints,
  showAirportDirectory,
  focusedAirport,
  selectedHotelPoints,
  focusedHotel,
  itineraryDayOptions,
  onAddPlaceToDayFromMap,
  anchorPicks,
  onSelectAirportFromMap,
  restaurantCandidatePoints,
  restaurantSearchArea,
  focusedRestaurant,
  hoveredRestaurantId,
  onSelectRestaurantFromMap,
  overlayRestaurants,
  selectedOverlayRestaurantId,
  onSelectOverlayRestaurant,
  itineraryFoodBadges,
  onViewportChange,
  onMapReady,
  setError
}: UseGooglePlanMapEngineParams): void {
  const pointsRef = useRef<PlanRoutePoint[]>(points);
  const fallbackQueryRef = useRef<string>(fallbackQuery);
  const focusedAirportRef = useRef<AirportDirectoryFocusRequest | null>(focusedAirport);
  const focusedHotelRef = useRef<FocusedHotelRequest | null>(focusedHotel);
  const selectedHotelPointsRef = useRef<SelectedHotelMapPoint[]>(selectedHotelPoints);
  const airportDirectoryPointsRef = useRef<AirportDirectoryMapPoint[]>(airportDirectoryPoints);
  const showAirportDirectoryRef = useRef<boolean>(showAirportDirectory);
  const itineraryDayOptionsRef = useRef<MapItineraryDayOption[]>(itineraryDayOptions);
  const focusAirportDirectoryRef = useRef<FocusAirportDirectoryFn | null>(null);
  const focusSelectedHotelRef = useRef<FocusSelectedHotelFn | null>(null);
  const syncRouteMarkersRef = useRef<SyncRouteMarkersFn | null>(null);
  const syncAirportDirectoryMarkersRef = useRef<SyncAirportDirectoryMarkersFn | null>(null);
  const syncSelectedHotelMarkersRef = useRef<SyncSelectedHotelMarkersFn | null>(null);
  const onAddPlaceToDayFromMapRef = useRef<typeof onAddPlaceToDayFromMap>(onAddPlaceToDayFromMap);
  const anchorPicksRef = useRef<typeof anchorPicks>(anchorPicks);
  const onSelectAirportFromMapRef = useRef<typeof onSelectAirportFromMap>(onSelectAirportFromMap);
  const restaurantCandidatePointsRef = useRef<RestaurantCandidateMapPoint[]>(restaurantCandidatePoints);
  const restaurantSearchAreaRef = useRef<RestaurantSearchArea | null>(restaurantSearchArea);
  const onSelectRestaurantFromMapRef = useRef<typeof onSelectRestaurantFromMap>(onSelectRestaurantFromMap);
  const syncRestaurantCandidatesRef = useRef<SyncRestaurantCandidatesFn | null>(null);
  const focusRestaurantRef = useRef<FocusRestaurantFn | null>(null);
  const hoverRestaurantRef = useRef<HoverRestaurantFn | null>(null);
  const highlightRouteMarkerRef = useRef<HighlightRouteMarkerFn | null>(null);
  const overlayRestaurantsRef = useRef<MapRestaurantPoint[]>(overlayRestaurants);
  const selectedOverlayRestaurantIdRef = useRef<string | null>(selectedOverlayRestaurantId);
  const onSelectOverlayRestaurantRef = useRef<typeof onSelectOverlayRestaurant>(onSelectOverlayRestaurant);
  const itineraryFoodBadgesRef = useRef<ItineraryFoodBadge[]>(itineraryFoodBadges);
  const onViewportChangeRef = useRef<typeof onViewportChange>(onViewportChange);
  const onMapReadyRef = useRef<typeof onMapReady>(onMapReady);
  const syncOverlayRestaurantsRef = useRef<SyncOverlayRestaurantsFn | null>(null);
  const selectOverlayRestaurantRef = useRef<SelectOverlayRestaurantFn | null>(null);
  const badgeItineraryFoodsRef = useRef<BadgeItineraryFoodsFn | null>(null);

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
    anchorPicksRef.current = anchorPicks;
  }, [anchorPicks]);

  useEffect(() => {
    syncRouteMarkersRef.current?.(points, fallbackQuery, false);
  }, [points, fallbackQuery]);

  // 맞추기 요청(일차 고르기, 전체 위치 보기)은 지도를 그날 장소에 한 번에 맞춘다
  useEffect(() => {
    syncRouteMarkersRef.current?.(pointsRef.current, fallbackQueryRef.current, true);
  }, [routeFitRequestId]);

  // 목록에서 고른 장소 핀 표시. 다른 날의 카드를 눌러 일차를 함께 바꿨으면 위의 맞추기가 먼저 시작해,
  // 고른 핀이 화면 밖인지는 다 옮긴 뒤에 본다
  useEffect(() => {
    highlightRouteMarkerRef.current?.(highlightedPlaceId);
  }, [highlightedPlaceId]);

  useEffect(() => {
    syncAirportDirectoryMarkersRef.current?.(airportDirectoryPoints, showAirportDirectory);
  }, [airportDirectoryPoints, showAirportDirectory]);

  useEffect(() => {
    restaurantCandidatePointsRef.current = restaurantCandidatePoints;
    restaurantSearchAreaRef.current = restaurantSearchArea;
    syncRestaurantCandidatesRef.current?.(restaurantCandidatePoints, restaurantSearchArea);
  }, [restaurantCandidatePoints, restaurantSearchArea]);

  useEffect(() => {
    onSelectRestaurantFromMapRef.current = onSelectRestaurantFromMap;
  }, [onSelectRestaurantFromMap]);

  useEffect(() => {
    if (!focusedRestaurant) {
      return;
    }
    focusRestaurantRef.current?.(focusedRestaurant);
  }, [focusedRestaurant]);

  useEffect(() => {
    hoverRestaurantRef.current?.(hoveredRestaurantId);
  }, [hoveredRestaurantId]);

  useEffect(() => {
    overlayRestaurantsRef.current = overlayRestaurants;
    syncOverlayRestaurantsRef.current?.(overlayRestaurants);
  }, [overlayRestaurants]);

  useEffect(() => {
    selectedOverlayRestaurantIdRef.current = selectedOverlayRestaurantId;
    selectOverlayRestaurantRef.current?.(selectedOverlayRestaurantId);
  }, [selectedOverlayRestaurantId]);

  useEffect(() => {
    onSelectOverlayRestaurantRef.current = onSelectOverlayRestaurant;
  }, [onSelectOverlayRestaurant]);

  useEffect(() => {
    itineraryFoodBadgesRef.current = itineraryFoodBadges;
    badgeItineraryFoodsRef.current?.(itineraryFoodBadges);
  }, [itineraryFoodBadges]);

  useEffect(() => {
    onViewportChangeRef.current = onViewportChange;
  }, [onViewportChange]);

  useEffect(() => {
    onMapReadyRef.current = onMapReady;
  }, [onMapReady]);

  useEffect(() => {
    let disposed = false;
    focusAirportDirectoryRef.current = null;
    focusSelectedHotelRef.current = null;
    syncRouteMarkersRef.current = null;
    syncAirportDirectoryMarkersRef.current = null;
    syncSelectedHotelMarkersRef.current = null;
    syncRestaurantCandidatesRef.current = null;
    focusRestaurantRef.current = null;
    hoverRestaurantRef.current = null;
    highlightRouteMarkerRef.current = null;
    syncOverlayRestaurantsRef.current = null;
    selectOverlayRestaurantRef.current = null;
    badgeItineraryFoodsRef.current = null;

    async function drawMap(): Promise<(() => void) | undefined> {
      if (!mapRef.current) {
        return;
      }

      if (!apiKey) {
        setError(MAP_KEY_MISSING_ERROR);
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

      // 지도에서 누른 곳의 카드. 일정에 담거나 숙소·공항으로 정하면 닫는다. select는 담을 장소의 정보를 준다
      const buildPlaceCard = (placeId: string, select: () => Promise<MapPlaceSelection | null>) =>
        buildPickCard({
          placeId,
          dayOptions: onAddPlaceToDayFromMapRef.current ? itineraryDayOptionsRef.current : [],
          picks: anchorPicksRef.current,
          isLodging: async (card) => {
            const location = await loadedLocation(card);
            return location !== null && isLodging(placeId, location);
          },
          onAdd: async (day, asVisit) => {
            const selection = await select();
            if (selection) {
              onAddPlaceToDayFromMapRef.current?.(day, selection, asVisit);
              infoWindow.close();
            }
          },
          onPickHotel: async () => {
            const selection = await fetchPlaceById(placeId);
            if (selection) {
              anchorPicksRef.current?.onPickHotel(selection);
              infoWindow.close();
            }
          },
          onPickAirport: (airport, targets) => {
            anchorPicksRef.current?.onPickAirport(airport, targets);
            infoWindow.close();
          }
        });

      const routeService = createRouteMarkerService({
        map,
        infoWindow,
        // 이미 일정에 있는 곳이라 담을 장소의 정보를 구글에 묻지 않는다
        buildAttractionCard: ({ placeId, placeName, lat, lng }) =>
          buildPlaceCard(placeId, async () => ({ placeName, placeId, lat, lng })),
        isDisposed: () => disposed
      });

      const airportDirectoryService = createAirportDirectoryService({
        map,
        infoWindow,
        onSelectAirportFromMap: (airportCode) => {
          onSelectAirportFromMapRef.current?.(airportCode);
        }
      });

      const restaurantCandidateService = createRestaurantCandidateService({
        map,
        onSelectRestaurantFromMap: (restaurantId) => {
          onSelectRestaurantFromMapRef.current?.(restaurantId);
        }
      });

      const restaurantOverlayService = createRestaurantOverlayService({
        map,
        onSelect: (restaurantId) => {
          onSelectOverlayRestaurantRef.current?.(restaurantId);
        }
      });

      const selectedHotelDefaultIcon = createSelectedHotelMarkerIcon();
      const selectedHotelHoverIcon = createSelectedHotelMarkerIcon(38);
      const selectedHotelBaseZIndex = 26;
      const selectedHotelHoverZIndex = 36;
      const selectedHotelMarkers = new Map<string, google.maps.Marker>();

      const clearSelectedHotelMarkers = () => {
        hideHoverLabel(map);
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
          attachHoverLabel(marker, map);
          marker.addListener("click", () => {
            const markerPosition = marker.getPosition();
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
        infoWindow.setContent(buildPlaceCard(placeId, () => fetchPlaceById(placeId)));

        if (iconEvent.latLng) {
          infoWindow.setPosition(iconEvent.latLng);
        }
        infoWindow.open({ map });
      });

      // 보이는 곳을 알려 받는 화면(일정 화면의 식당 보기)에만 계산해 알린다
      const idleListener = map.addListener("idle", () => {
        onViewportChangeRef.current?.(getVisibleBounds(map));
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
      syncSelectedHotelMarkersRef.current = (hotels) => {
        syncSelectedHotelMarkers(hotels);
      };
      focusSelectedHotelRef.current = (hotel) => {
        focusSelectedHotel(hotel);
      };
      syncRestaurantCandidatesRef.current = (candidates, area) => {
        restaurantCandidateService.render(candidates, area);
      };
      focusRestaurantRef.current = (request) => {
        restaurantCandidateService.focus(request);
      };
      hoverRestaurantRef.current = (restaurantId) => {
        restaurantCandidateService.hover(restaurantId);
      };
      highlightRouteMarkerRef.current = (placeId) => {
        routeService.highlight(placeId);
      };
      syncOverlayRestaurantsRef.current = (restaurants) => {
        restaurantOverlayService.render(restaurants);
      };
      selectOverlayRestaurantRef.current = (restaurantId) => {
        restaurantOverlayService.select(restaurantId);
      };
      badgeItineraryFoodsRef.current = (badges) => {
        restaurantOverlayService.badge(badges);
      };

      // 지도를 처음 열면 그날 장소에 맞춘다
      void routeService.sync(pointsRef.current, fallbackQueryRef.current, true);
      airportDirectoryService.render(airportDirectoryPointsRef.current, showAirportDirectoryRef.current);
      syncSelectedHotelMarkers(selectedHotelPointsRef.current);
      restaurantCandidateService.render(restaurantCandidatePointsRef.current, restaurantSearchAreaRef.current);
      restaurantOverlayService.select(selectedOverlayRestaurantIdRef.current);
      restaurantOverlayService.render(overlayRestaurantsRef.current);
      restaurantOverlayService.badge(itineraryFoodBadgesRef.current);
      if (focusedAirportRef.current) {
        airportDirectoryService.focus(focusedAirportRef.current);
      }
      if (focusedHotelRef.current) {
        focusSelectedHotel(focusedHotelRef.current);
      }
      onMapReadyRef.current?.({ map, card: infoWindow });

      return () => {
        onMapReadyRef.current?.(null);
        focusAirportDirectoryRef.current = null;
        focusSelectedHotelRef.current = null;
        syncRouteMarkersRef.current = null;
        syncAirportDirectoryMarkersRef.current = null;
        syncSelectedHotelMarkersRef.current = null;
        syncRestaurantCandidatesRef.current = null;
        focusRestaurantRef.current = null;
        hoverRestaurantRef.current = null;
        highlightRouteMarkerRef.current = null;
        syncOverlayRestaurantsRef.current = null;
        selectOverlayRestaurantRef.current = null;
        badgeItineraryFoodsRef.current = null;
        routeService.dispose();
        airportDirectoryService.dispose();
        restaurantCandidateService.dispose();
        restaurantOverlayService.dispose();
        clearSelectedHotelMarkers();
        clickListener.remove();
        idleListener.remove();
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
      .catch(() => {
        if (disposed) {
          return;
        }
        // Google 지도 스크립트를 받지 못한 이유(영어)는 지도 불러오기 모듈이 콘솔에 남긴다
        setError(MAP_LOAD_ERROR);
      });

    return () => {
      disposed = true;
      focusAirportDirectoryRef.current = null;
      focusSelectedHotelRef.current = null;
      syncRouteMarkersRef.current = null;
      syncAirportDirectoryMarkersRef.current = null;
      syncSelectedHotelMarkersRef.current = null;
      syncRestaurantCandidatesRef.current = null;
      focusRestaurantRef.current = null;
      hoverRestaurantRef.current = null;
      highlightRouteMarkerRef.current = null;
      syncOverlayRestaurantsRef.current = null;
      selectOverlayRestaurantRef.current = null;
      badgeItineraryFoodsRef.current = null;
      if (detachMapListeners) {
        detachMapListeners();
      }
    };
  }, [apiKey, mapRef, setError]);
}
