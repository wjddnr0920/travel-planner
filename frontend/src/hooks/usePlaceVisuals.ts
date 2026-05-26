import { useEffect, useMemo, useState } from "react";

import type { PlaceRegistryItem } from "../types";
import { getGoogleMapsLoader } from "../lib/googleMapsLoader";

export interface PlaceVisualInfo {
  photoUrl?: string;
  rating?: number;
  userRatingsTotal?: number;
}

export interface UsePlaceVisualsResult {
  visualsByPlaceName: Record<string, PlaceVisualInfo>;
  isLoading: boolean;
}

interface UsePlaceVisualsParams {
  placeNames: string[];
  placeRegistry: Record<string, PlaceRegistryItem>;
  fallbackQuery: string;
}

const placeIdCache = new Map<string, PlaceVisualInfo>();

function normalize(text: string): string {
  return text.trim().toLowerCase();
}

function findPlaceIdByName(placeName: string, placeRegistry: Record<string, PlaceRegistryItem>): string | null {
  const needle = normalize(placeName);
  if (!needle) {
    return null;
  }

  for (const [placeId, record] of Object.entries(placeRegistry)) {
    const query = normalize(record.query ?? "");
    const displayName = normalize(record.display_name ?? "");
    if (query === needle || displayName === needle) {
      return placeId;
    }
  }

  return null;
}

function getDetailsByPlaceId(
  service: google.maps.places.PlacesService,
  placeId: string
): Promise<google.maps.places.PlaceResult | null> {
  return new Promise((resolve) => {
    service.getDetails(
      {
        placeId,
        fields: ["name", "rating", "user_ratings_total", "photos"]
      },
      (result, status) => {
        if (status === google.maps.places.PlacesServiceStatus.OK && result) {
          resolve(result);
          return;
        }
        resolve(null);
      }
    );
  });
}

function findPlaceIdByQuery(
  service: google.maps.places.PlacesService,
  query: string
): Promise<string | null> {
  return new Promise((resolve) => {
    service.findPlaceFromQuery(
      {
        query,
        fields: ["place_id"]
      },
      (results, status) => {
        if (status === google.maps.places.PlacesServiceStatus.OK && results && results[0]?.place_id) {
          resolve(results[0].place_id);
          return;
        }
        resolve(null);
      }
    );
  });
}

function toVisualInfo(detail: google.maps.places.PlaceResult): PlaceVisualInfo {
  const photoUrl = detail.photos?.[0]?.getUrl({ maxWidth: 900, maxHeight: 700 });
  return {
    photoUrl,
    rating: detail.rating ?? undefined,
    userRatingsTotal: detail.user_ratings_total ?? undefined
  };
}

export function usePlaceVisuals({
  placeNames,
  placeRegistry,
  fallbackQuery
}: UsePlaceVisualsParams): UsePlaceVisualsResult {
  const [visualsByPlaceName, setVisualsByPlaceName] = useState<Record<string, PlaceVisualInfo>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [loadedRequestKey, setLoadedRequestKey] = useState<string | null>(null);
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();

  const uniquePlaces = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const place of placeNames) {
      const normalized = place.trim();
      if (!normalized || seen.has(normalized)) {
        continue;
      }
      seen.add(normalized);
      out.push(normalized);
    }
    return out;
  }, [placeNames]);
  const visualRequestKey = useMemo(() => {
    const placeTokens = uniquePlaces.map((placeName) => {
      const placeId = findPlaceIdByName(placeName, placeRegistry) ?? "";
      return `${placeName}:${placeId}`;
    }).sort();
    return `${fallbackQuery.trim()}\u0001${placeTokens.join("\u0000")}`;
  }, [fallbackQuery, placeRegistry, uniquePlaces]);

  useEffect(() => {
    let disposed = false;

    async function loadVisuals() {
      if (!apiKey || uniquePlaces.length === 0) {
        setVisualsByPlaceName({});
        setIsLoading(false);
        setLoadedRequestKey(visualRequestKey);
        return;
      }

      setIsLoading(true);
      const loader = getGoogleMapsLoader(apiKey);
      await loader.load();
      if (disposed) {
        return;
      }

      const service = new google.maps.places.PlacesService(document.createElement("div"));
      const nextVisuals: Record<string, PlaceVisualInfo> = {};

      for (const placeName of uniquePlaces) {
        const placeIdFromRegistry = findPlaceIdByName(placeName, placeRegistry);
        let placeId = placeIdFromRegistry;

        if (!placeId) {
          placeId = await findPlaceIdByQuery(service, `${fallbackQuery} ${placeName}`.trim());
        }

        if (!placeId) {
          continue;
        }

        const cached = placeIdCache.get(placeId);
        if (cached) {
          nextVisuals[placeName] = cached;
          continue;
        }

        const detail = await getDetailsByPlaceId(service, placeId);
        if (!detail) {
          continue;
        }

        const visual = toVisualInfo(detail);
        placeIdCache.set(placeId, visual);
        nextVisuals[placeName] = visual;
      }

      if (!disposed) {
        setVisualsByPlaceName(nextVisuals);
        setIsLoading(false);
        setLoadedRequestKey(visualRequestKey);
      }
    }

    void loadVisuals().catch(() => {
      if (!disposed) {
        setVisualsByPlaceName({});
        setIsLoading(false);
        setLoadedRequestKey(visualRequestKey);
      }
    });

    return () => {
      disposed = true;
    };
  }, [apiKey, fallbackQuery, placeRegistry, uniquePlaces, visualRequestKey]);

  return {
    visualsByPlaceName,
    isLoading: isLoading || Boolean(apiKey && uniquePlaces.length > 0 && loadedRequestKey !== visualRequestKey)
  };
}
