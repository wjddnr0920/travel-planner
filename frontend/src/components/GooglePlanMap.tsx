import { useEffect, useMemo, useRef, useState } from "react";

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

async function centerByAddress(map: google.maps.Map, address: string): Promise<void> {
  const geocoder = new google.maps.Geocoder();
  const geocode = await geocoder.geocode({ address });
  const location = geocode.results?.[0]?.geometry?.location;
  if (!location) {
    return;
  }

  map.setCenter(location);
  map.setZoom(13);
  new google.maps.Marker({ map, position: location, title: address });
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
  button.textContent = selectedDayIndex !== null ? `${selectedDayIndex}일차에 추가` : "일차 선택 후 추가";
  button.setAttribute("aria-label", `${placeName} 일정에 추가`);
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
        setError("VITE_GOOGLE_MAPS_API_KEY가 없어 기본 지도를 표시할 수 없습니다.");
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

      const directionsRenderer = new google.maps.DirectionsRenderer({
        map,
        suppressMarkers: true
      });
      const routeMarkers: google.maps.Marker[] = [];
      const clearRouteMarkers = () => {
        for (const marker of routeMarkers) {
          marker.setMap(null);
        }
        routeMarkers.length = 0;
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
            const content = buildPoiInfoContent({
              placeId,
              placeName: placeName || "선택한 장소",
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

      if (normalizedPoints.length >= 2) {
        const directionsService = new google.maps.DirectionsService();
        const origin = normalizedPoints[0];
        const destination = normalizedPoints[normalizedPoints.length - 1];
        const waypoints = normalizedPoints.slice(1, -1).map((point) => ({
          location: point,
          stopover: true
        }));

        directionsService.route(
          {
            origin,
            destination,
            waypoints,
            optimizeWaypoints: false,
            travelMode: google.maps.TravelMode.DRIVING
          },
          async (result, status) => {
            if (disposed) {
              return;
            }

            if (status === google.maps.DirectionsStatus.OK && result) {
              directionsRenderer.setDirections(result);
              clearRouteMarkers();

              const legs = result.routes[0]?.legs || [];
              if (legs.length > 0) {
                for (let index = 0; index < legs.length; index += 1) {
                  const leg = legs[index];
                  routeMarkers.push(
                    new google.maps.Marker({
                      map,
                      position: leg.start_location,
                      label: String(index + 1)
                    })
                  );
                }

                const lastLeg = legs[legs.length - 1];
                routeMarkers.push(
                  new google.maps.Marker({
                    map,
                    position: lastLeg.end_location,
                    label: String(legs.length + 1)
                  })
                );
              }
              return;
            }

            await centerByAddress(map, origin || fallbackQuery || "오사카");
          }
        );
        return () => {
          clearRouteMarkers();
          clickListener.remove();
          infoWindow.close();
        };
      }

      const query = normalizedPoints[0] || fallbackQuery || "오사카";
      await centerByAddress(map, query);
      return () => {
        clearRouteMarkers();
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
        const message = err instanceof Error ? err.message : "지도 로딩에 실패했습니다.";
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
