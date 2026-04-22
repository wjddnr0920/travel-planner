import { useEffect, useMemo, useRef, useState } from "react";
import { MarkerClusterer } from "@googlemaps/markerclusterer";

import { listCommunityPlaces } from "../api";
import type { CommunityPlaceMarker } from "../types";
import { getGoogleMapsLoader } from "../lib/googleMapsLoader";

interface GooglePlanMapProps {
  points: string[];
  fallbackQuery: string;
  selectedDayIndex: number | null;
  onAddPlaceFromMap?: (placeName: string) => void;
}

function normalizePlaces(values: string[]): string[] {
  const out: string[] = [];
  for (const value of values) {
    const normalized = value.trim();
    if (!normalized) {
      continue;
    }
    out.push(normalized);
  }
  return out;
}

async function centerByAddress(map: google.maps.Map, address: string): Promise<google.maps.Marker | null> {
  const target = address.trim();
  if (!target) {
    return null;
  }
  const geocoder = new google.maps.Geocoder();
  const geocode = await geocoder.geocode({ address: target });
  const location = geocode.results?.[0]?.geometry?.location;
  if (!location) {
    return null;
  }

  map.setCenter(location);
  map.setZoom(13);
  return new google.maps.Marker({ map, position: location, title: target });
}

function buildPoiInfoContent({
  placeId,
  placeName,
  selectedDayIndex,
  onClickAdd
}: {
  placeId: string;
  placeName: string;
  selectedDayIndex: number | null;
  onClickAdd: (() => void) | null;
}): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "map-poi-info";

  const appendCompactDetails = () => {
    const compactCard = document.createElement("gmp-place-details-compact");
    compactCard.className = "map-poi-ui-kit";
    compactCard.setAttribute("orientation", "vertical");
    compactCard.setAttribute("truncation-preferred", "");

    const placeRequest = document.createElement("gmp-place-details-place-request");
    placeRequest.setAttribute("place", placeId);
    compactCard.appendChild(placeRequest);
    compactCard.appendChild(document.createElement("gmp-place-all-content"));
    root.appendChild(compactCard);
  };

  const fullDetailsClass = customElements.get("gmp-place-details");
  if (fullDetailsClass) {
    const detailCard = document.createElement("gmp-place-details");
    detailCard.className = "map-poi-ui-kit";
    detailCard.setAttribute("size", "large");

    const detailCardWithConfigure = detailCard as unknown as {
      configureFromPlace?: (place: google.maps.places.Place) => Promise<void>;
    };
    if (typeof detailCardWithConfigure.configureFromPlace === "function") {
      root.appendChild(detailCard);
      const place = new google.maps.places.Place({
        id: placeId,
        requestedLanguage: "ko",
        requestedRegion: "kr"
      });
      void detailCardWithConfigure.configureFromPlace(place).catch(() => {
        if (detailCard.parentNode === root) {
          root.removeChild(detailCard);
        }
        appendCompactDetails();
      });
    } else {
      appendCompactDetails();
    }
  } else {
    appendCompactDetails();
  }

  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-poi-add-button";
  button.textContent = selectedDayIndex !== null ? `Add to Day ${selectedDayIndex}` : "Select a day to add";
  button.setAttribute("aria-label", `Add ${placeName} to itinerary`);
  const disabled = selectedDayIndex === null || !onClickAdd;
  button.disabled = disabled;
  if (!disabled && onClickAdd) {
    button.addEventListener("click", onClickAdd);
  }
  root.appendChild(button);

  return root;
}

function buildCommunityPlaceInfoContent({
  place,
  selectedDayIndex,
  onClickAdd
}: {
  place: CommunityPlaceMarker;
  selectedDayIndex: number | null;
  onClickAdd: (() => void) | null;
}): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "map-community-info";

  const title = document.createElement("h4");
  title.textContent = place.display_name;
  root.appendChild(title);

  const meta = document.createElement("p");
  const typeText = place.type?.trim() ? place.type.trim() : "Unknown";
  meta.className = "map-community-meta";
  meta.textContent = typeText;
  root.appendChild(meta);

  const address = document.createElement("p");
  address.className = "map-community-address";
  address.textContent = place.address;
  root.appendChild(address);

  const mapLink = document.createElement("a");
  mapLink.className = "map-community-link";
  mapLink.href = place.google_map_url;
  mapLink.target = "_blank";
  mapLink.rel = "noreferrer noopener";
  mapLink.textContent = "Open in Google Maps";
  root.appendChild(mapLink);

  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-poi-add-button";
  button.textContent = selectedDayIndex !== null ? `Add to Day ${selectedDayIndex}` : "Select a day to add";
  button.setAttribute("aria-label", `Add ${place.display_name} to itinerary`);
  const disabled = selectedDayIndex === null || !onClickAdd;
  button.disabled = disabled;
  if (!disabled && onClickAdd) {
    button.addEventListener("click", onClickAdd);
  }
  root.appendChild(button);

  return root;
}

export default function GooglePlanMap({
  points,
  fallbackQuery,
  selectedDayIndex,
  onAddPlaceFromMap
}: GooglePlanMapProps) {
  const mapRef = useRef<HTMLDivElement>(null);
  const onAddPlaceFromMapRef = useRef<GooglePlanMapProps["onAddPlaceFromMap"]>(onAddPlaceFromMap);
  const [error, setError] = useState<string | null>(null);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
  const normalizedPoints = useMemo(() => normalizePlaces(points), [points]);

  useEffect(() => {
    onAddPlaceFromMapRef.current = onAddPlaceFromMap;
  }, [onAddPlaceFromMap]);

  useEffect(() => {
    let disposed = false;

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
      const communityMarkers: google.maps.Marker[] = [];
      const communityClusterer = new MarkerClusterer({ map });
      let fallbackMarker: google.maps.Marker | null = null;

      const clearRouteMarkers = () => {
        for (const marker of routeMarkers) {
          google.maps.event.clearInstanceListeners(marker);
          marker.setMap(null);
        }
        routeMarkers.length = 0;
      };

      const clearCommunityMarkers = () => {
        communityClusterer.clearMarkers();
        for (const marker of communityMarkers) {
          google.maps.event.clearInstanceListeners(marker);
          marker.setMap(null);
        }
        communityMarkers.length = 0;
      };

      const geocoder = new google.maps.Geocoder();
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
            const content = buildPoiInfoContent({
              placeId,
              placeName: placeName || "Unknown place",
              selectedDayIndex,
              onClickAdd:
                placeName && selectedDayIndex !== null && onAddPlaceFromMapRef.current
                  ? () => {
                      onAddPlaceFromMapRef.current?.(placeName);
                      infoWindow.close();
                    }
                  : null
            });

            infoWindow.setContent(content);

            const position = place.geometry?.location || iconEvent.latLng;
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
          const marker = new google.maps.Marker({
            position: { lat: place.lat, lng: place.lng },
            title: place.display_name,
            icon: {
              path: google.maps.SymbolPath.CIRCLE,
              fillColor: "#1f2937",
              fillOpacity: 0.92,
              strokeColor: "#ffffff",
              strokeWeight: 2,
              scale: 9
            },
            zIndex: 10
          });

          marker.addListener("click", () => {
            const content = buildCommunityPlaceInfoContent({
              place,
              selectedDayIndex,
              onClickAdd:
                selectedDayIndex !== null && onAddPlaceFromMapRef.current
                  ? () => {
                      onAddPlaceFromMapRef.current?.(place.display_name);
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
        }
        communityClusterer.addMarkers(communityMarkers);
      };

      const loadCommunityMarkersByBounds = async () => {
        const bounds = map.getBounds();
        if (!bounds) {
          return;
        }
        const southWest = bounds.getSouthWest();
        const northEast = bounds.getNorthEast();
        const requestSeq = ++communityRequestSeq;

        communityAbortController?.abort();
        const controller = new AbortController();
        communityAbortController = controller;

        try {
          const places = await listCommunityPlaces({
            minLat: southWest.lat(),
            maxLat: northEast.lat(),
            minLng: southWest.lng(),
            maxLng: northEast.lng(),
            limit: 500,
            signal: controller.signal
          });
          if (disposed || requestSeq !== communityRequestSeq) {
            return;
          }
          renderCommunityMarkers(places);
        } catch (err) {
          if (disposed || controller.signal.aborted) {
            return;
          }
          console.error("Failed to load community place markers", err);
        }
      };

      if (normalizedPoints.length > 0) {
        clearRouteMarkers();
        const bounds = new google.maps.LatLngBounds();
        let markerCount = 0;

        for (const point of normalizedPoints) {
          try {
            const geocode = await geocoder.geocode({ address: point });
            const location = geocode.results?.[0]?.geometry?.location;
            if (!location) {
              continue;
            }

            markerCount += 1;
            bounds.extend(location);
            routeMarkers.push(
              new google.maps.Marker({
                map,
                position: location,
                label: String(markerCount),
                title: point
              })
            );
          } catch {
            // Ignore geocode failures per point.
          }
        }

        if (markerCount > 1) {
          map.fitBounds(bounds);
        } else if (markerCount === 1) {
          map.setCenter(bounds.getCenter());
          map.setZoom(13);
        } else {
          fallbackMarker = await centerByAddress(map, fallbackQuery || "Japan");
        }
      } else {
        fallbackMarker = await centerByAddress(map, fallbackQuery || "Japan");
      }

      const idleListener = map.addListener("idle", () => {
        void loadCommunityMarkersByBounds();
      });
      void loadCommunityMarkersByBounds();

      return () => {
        communityAbortController?.abort();
        clearRouteMarkers();
        clearCommunityMarkers();
        clickListener.remove();
        idleListener.remove();
        infoWindow.close();
        if (fallbackMarker) {
          fallbackMarker.setMap(null);
          fallbackMarker = null;
        }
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
      if (detachMapListeners) {
        detachMapListeners();
      }
    };
  }, [apiKey, fallbackQuery, normalizedPoints, selectedDayIndex]);

  return (
    <div className="map-canvas-wrap">
      <div ref={mapRef} className="map-canvas" />
      {error ? <div className="map-fallback">{error}</div> : null}
    </div>
  );
}
