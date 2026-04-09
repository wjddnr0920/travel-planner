import { useEffect, useMemo, useRef, useState } from "react";

import { getGoogleMapsLoader } from "../lib/googleMapsLoader";

interface GooglePlanMapProps {
  points: string[];
  fallbackQuery: string;
}

function normalizePlaces(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const normalized = value.trim();
    if (!normalized || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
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

export default function GooglePlanMap({ points, fallbackQuery }: GooglePlanMapProps) {
  const mapRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
  const normalizedPoints = useMemo(() => normalizePlaces(points), [points]);

  useEffect(() => {
    let disposed = false;

    async function drawMap() {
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
        suppressMarkers: false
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
              return;
            }

            await centerByAddress(map, origin || fallbackQuery || "오사카");
          }
        );
        return;
      }

      const query = normalizedPoints[0] || fallbackQuery || "오사카";
      await centerByAddress(map, query);
    }

    void drawMap().catch((err: unknown) => {
      if (disposed) {
        return;
      }
      const message = err instanceof Error ? err.message : "지도 로딩에 실패했습니다.";
      setError(message);
    });

    return () => {
      disposed = true;
    };
  }, [apiKey, fallbackQuery, normalizedPoints]);

  return (
    <div className="map-canvas-wrap">
      <div ref={mapRef} className="map-canvas" />
      {error ? <div className="map-fallback">{error}</div> : null}
    </div>
  );
}
