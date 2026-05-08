import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { MarkerClusterer, type Cluster } from "@googlemaps/markerclusterer";

import { listCommunityPlaces } from "../../api";
import { getGoogleMapsLoader } from "../../lib/googleMapsLoader";
import type { CommunityPlaceMarker, PlanRoutePoint } from "../../types";
import { CLUSTER_ONLY_ZOOM_THRESHOLD, ClusterOnlyWhenZoomedOutAlgorithm } from "./clusterAlgorithm";
import {
  centerByAddress,
  estimateZoomToFitBounds,
  fitSinglePointWithPadding,
  getOverlayAwareViewportPadding,
  getSearchViewportFromMap
} from "./geometry";
import { buildAirportInfoContent, buildCommunityPlaceInfoContent, buildPoiInfoContent } from "./infoContent";
import { createAirportDirectoryMarkerIcon, createRestaurantMarkerIcon, createRouteMarkerIcon } from "./markerIcons";
import type { AirportDirectoryFocusRequest, AirportDirectoryMapPoint, GooglePlanMapProps } from "./types";

type SyncRouteMarkersFn = (points: PlanRoutePoint[], fallback: string, shouldFit: boolean) => void;
type SyncAirportDirectoryMarkersFn = (airports: AirportDirectoryMapPoint[], visible: boolean) => void;
type FocusCommunityPlaceFn = (googlePlaceId: string) => void;
type FocusAirportDirectoryFn = (airport: AirportDirectoryFocusRequest) => void;

interface UseGooglePlanMapEngineParams {
  mapRef: RefObject<HTMLDivElement | null>;
  apiKey: string | undefined;
  points: PlanRoutePoint[];
  fallbackQuery: string;
  routeFitRequestId: number;
  airportDirectoryPoints: AirportDirectoryMapPoint[];
  showAirportDirectory: boolean;
  focusedAirport: AirportDirectoryFocusRequest | null;
  selectedDayIndex: number | null;
  onAddPlaceFromMap?: GooglePlanMapProps["onAddPlaceFromMap"];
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
  selectedDayIndex,
  onAddPlaceFromMap,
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
  const airportDirectoryPointsRef = useRef<AirportDirectoryMapPoint[]>(airportDirectoryPoints);
  const showAirportDirectoryRef = useRef<boolean>(showAirportDirectory);
  const searchCommunityPlacesRef = useRef<(() => void) | null>(null);
  const focusCommunityPlaceRef = useRef<FocusCommunityPlaceFn | null>(null);
  const focusAirportDirectoryRef = useRef<FocusAirportDirectoryFn | null>(null);
  const syncRouteMarkersRef = useRef<SyncRouteMarkersFn | null>(null);
  const syncAirportDirectoryMarkersRef = useRef<SyncAirportDirectoryMarkersFn | null>(null);
  const onAddPlaceFromMapRef = useRef<GooglePlanMapProps["onAddPlaceFromMap"]>(onAddPlaceFromMap);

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
    onAddPlaceFromMapRef.current = onAddPlaceFromMap;
  }, [onAddPlaceFromMap]);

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
    syncRouteMarkersRef.current = null;
    syncAirportDirectoryMarkersRef.current = null;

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

      const routeMarkers: google.maps.Marker[] = [];
      const airportDirectoryMarkers: google.maps.Marker[] = [];
      const airportDirectoryMarkerById = new Map<string, google.maps.Marker>();
      const communityMarkers: google.maps.Marker[] = [];
      const communityMarkerByPlaceId = new Map<string, google.maps.Marker>();
      const searchedPlaceById = new Map<string, CommunityPlaceMarker>();
      const clusterZoomTimerIds: number[] = [];
      let markerHighlightTimerId: number | null = null;
      let highlightedMarker: google.maps.Marker | null = null;
      const clearClusterZoomTimers = () => {
        for (const timerId of clusterZoomTimerIds) {
          window.clearTimeout(timerId);
        }
        clusterZoomTimerIds.length = 0;
      };
      const clearMarkerHighlight = () => {
        if (highlightedMarker) {
          highlightedMarker.setIcon(createRestaurantMarkerIcon(38));
          highlightedMarker.setZIndex(10);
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
        marker.setIcon(createRestaurantMarkerIcon(46));
        marker.setZIndex(40);
        highlightedMarker = marker;
        markerHighlightTimerId = window.setTimeout(() => {
          clearMarkerHighlight();
          markerHighlightTimerId = null;
        }, 1200);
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
      const communityClusterer = new MarkerClusterer({
        map,
        algorithm: new ClusterOnlyWhenZoomedOutAlgorithm(CLUSTER_ONLY_ZOOM_THRESHOLD),
        onClusterClick: (_event, cluster, clickedMap) => {
          smoothZoomToCluster(cluster, clickedMap);
        }
      });
      let fallbackMarker: google.maps.Marker | null = null;
      let routeRenderSeq = 0;
      const clearFallbackMarker = () => {
        if (fallbackMarker) {
          fallbackMarker.setMap(null);
          fallbackMarker = null;
        }
      };

      const clearRouteMarkers = () => {
        for (const marker of routeMarkers) {
          google.maps.event.clearInstanceListeners(marker);
          marker.setMap(null);
        }
        routeMarkers.length = 0;
      };

      const clearAirportDirectoryMarkers = () => {
        for (const marker of airportDirectoryMarkers) {
          google.maps.event.clearInstanceListeners(marker);
          marker.setMap(null);
        }
        airportDirectoryMarkers.length = 0;
        airportDirectoryMarkerById.clear();
      };

      const clearCommunityMarkers = () => {
        communityClusterer.clearMarkers();
        communityMarkerByPlaceId.clear();
        searchedPlaceById.clear();
        clearMarkerHighlightTimer();
        clearMarkerHighlight();
        for (const marker of communityMarkers) {
          google.maps.event.clearInstanceListeners(marker);
          marker.setMap(null);
        }
        communityMarkers.length = 0;
      };

      const placesService = new google.maps.places.PlacesService(map);
      const infoWindow = new google.maps.InfoWindow({
        maxWidth: 360
      });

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
            fields: ["name", "geometry"]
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
            const content = buildPoiInfoContent({
              placeId,
              placeName: placeName || "Unknown place",
              selectedDayIndex: currentSelectedDayIndex,
              onClickAdd:
                placeName && currentSelectedDayIndex !== null && onAddPlaceFromMapRef.current
                  ? () => {
                      onAddPlaceFromMapRef.current?.({
                        placeName,
                        placeId,
                        lat: typeof lat === "number" ? lat : undefined,
                        lng: typeof lng === "number" ? lng : undefined
                      });
                      infoWindow.close();
                    }
                  : null
            });

            infoWindow.setContent(content);

            if (position) {
              infoWindow.setPosition(position);
            }
            infoWindow.open({ map });
          }
        );
      });

      let communityAbortController: AbortController | null = null;
      let communityRequestSeq = 0;

      const renderCommunityMarkers = (places: CommunityPlaceMarker[]) => {
        clearCommunityMarkers();

        for (const place of places) {
          searchedPlaceById.set(place.google_place_id, place);
          const marker = new google.maps.Marker({
            position: { lat: place.lat, lng: place.lng },
            title: place.display_name,
            icon: createRestaurantMarkerIcon(38),
            zIndex: 10
          });

          marker.addListener("click", () => {
            setActivePlaceId(place.google_place_id);
            const currentSelectedDayIndex = selectedDayIndexRef.current;
            const content = buildCommunityPlaceInfoContent({
              place,
              selectedDayIndex: currentSelectedDayIndex,
              onClickAdd:
                currentSelectedDayIndex !== null && onAddPlaceFromMapRef.current
                  ? () => {
                      onAddPlaceFromMapRef.current?.({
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
        communityClusterer.addMarkers(communityMarkers);
      };

      const focusAirportDirectoryMarker = (airport: AirportDirectoryFocusRequest) => {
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

      const renderAirportDirectoryMarkers = (airports: AirportDirectoryMapPoint[], visible: boolean) => {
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
            focusAirportDirectoryMarker({
              requestId: 0,
              ...airport
            });
          });
          airportDirectoryMarkers.push(marker);
        }
      };
      syncAirportDirectoryMarkersRef.current = (airports, visible) => {
        renderAirportDirectoryMarkers(airports, visible);
      };
      focusAirportDirectoryRef.current = (airport) => {
        focusAirportDirectoryMarker(airport);
      };
      focusCommunityPlaceRef.current = (googlePlaceId: string) => {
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
        if (currentZoom <= CLUSTER_ONLY_ZOOM_THRESHOLD) {
          map.setZoom(CLUSTER_ONLY_ZOOM_THRESHOLD + 1);
        }

        highlightMarker(marker);
        const currentSelectedDayIndex = selectedDayIndexRef.current;
        const content = buildCommunityPlaceInfoContent({
          place,
          selectedDayIndex: currentSelectedDayIndex,
          onClickAdd:
            currentSelectedDayIndex !== null && onAddPlaceFromMapRef.current
              ? () => {
                  onAddPlaceFromMapRef.current?.({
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

      const loadCommunityMarkersForCurrentView = async () => {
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
          if (disposed || requestSeq !== communityRequestSeq) {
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
            setSearchStatus(`${visiblePlaces.length}개의 식당을 표시했습니다.`);
          }
        } catch (err) {
          if (disposed || controller.signal.aborted) {
            return;
          }
          console.error("Failed to load community place markers", err);
          setSearchStatus("식당 검색에 실패했습니다. 잠시 후 다시 시도해 주세요.");
        }
      };
      searchCommunityPlacesRef.current = () => {
        void loadCommunityMarkersForCurrentView();
      };
      setSearchStatus("지도를 이동/확대한 뒤 '식당 검색' 버튼을 눌러 주세요.");

      const renderRouteMarkers = async (
        routePoints: PlanRoutePoint[],
        nextFallbackQuery: string,
        shouldFit: boolean
      ) => {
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
            const marker = new google.maps.Marker({
              map,
              position: location,
              icon: createRouteMarkerIcon(pointType),
              label: isAttraction
                ? {
                    text: String(attractionCount),
                    color: "#ffffff",
                    fontSize: "16px",
                    fontWeight: "700"
                  }
                : undefined,
              title: point.placeName
            });
            marker.addListener("click", () => {
              const placeName = point.placeName.trim() || "Unknown place";
              const currentSelectedDayIndex = selectedDayIndexRef.current;
              const content = buildPoiInfoContent({
                placeId: point.placeId,
                placeName,
                selectedDayIndex: currentSelectedDayIndex,
                onClickAdd:
                  currentSelectedDayIndex !== null && onAddPlaceFromMapRef.current
                    ? () => {
                        onAddPlaceFromMapRef.current?.({
                          placeName,
                          placeId: point.placeId,
                          lat: point.lat,
                          lng: point.lng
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

        const nextFallbackMarker = await centerByAddress(map, nextFallbackQuery || "Japan", viewportPadding);
        if (disposed || requestSeq !== routeRenderSeq) {
          nextFallbackMarker?.setMap(null);
        } else {
          fallbackMarker = nextFallbackMarker;
        }
      };
      syncRouteMarkersRef.current = (routePoints, nextFallbackQuery, shouldFit) => {
        void renderRouteMarkers(routePoints, nextFallbackQuery, shouldFit);
      };
      void renderRouteMarkers(pointsRef.current, fallbackQueryRef.current, true);

      renderAirportDirectoryMarkers(airportDirectoryPointsRef.current, showAirportDirectoryRef.current);
      if (focusedAirportRef.current) {
        focusAirportDirectoryMarker(focusedAirportRef.current);
      }

      return () => {
        communityAbortController?.abort();
        clearClusterZoomTimers();
        searchCommunityPlacesRef.current = null;
        focusCommunityPlaceRef.current = null;
        focusAirportDirectoryRef.current = null;
        syncRouteMarkersRef.current = null;
        syncAirportDirectoryMarkersRef.current = null;
        clearRouteMarkers();
        clearAirportDirectoryMarkers();
        clearCommunityMarkers();
        clickListener.remove();
        infoWindow.close();
        clearFallbackMarker();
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
      syncRouteMarkersRef.current = null;
      syncAirportDirectoryMarkersRef.current = null;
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

