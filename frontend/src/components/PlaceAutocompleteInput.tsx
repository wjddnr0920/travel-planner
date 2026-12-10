import { useEffect, useRef, useState } from "react";

import { getGoogleMapsLoader } from "../lib/googleMapsLoader";
import { toMapSearchDestination } from "../lib/plannerHelpers";

interface PlaceAutocompleteInputProps {
  className?: string;
  placeholder?: string;
  placeTypes?: string[];
  locationBiasQuery?: string;
  // 장소를 고른 뒤 검색어를 지운다. 여러 곳을 연달아 고르는 칸에서 쓴다
  clearOnSelect?: boolean;
  // types는 Google 장소 종류다(관광지 추가에서 먹고 마시는 곳을 나눈다). 받지 못했으면 빈 목록이다
  onSelectPlace: (place: {
    placeName: string;
    placeId: string;
    lat?: number;
    lng?: number;
    address?: string;
    types: string[];
  }) => void;
}

type PlaceLike = {
  id?: string | null;
  displayName?: string | null;
  formattedAddress?: string | null;
  location?: google.maps.LatLng | google.maps.LatLngLiteral | null;
  types?: string[] | null;
  fetchFields?: (request: { fields: string[] }) => Promise<unknown>;
};

type PlaceAutocompleteWidgetElement = HTMLElement & {
  value?: string | null;
  includedPrimaryTypes?: string[] | null;
  locationBias?: google.maps.places.LocationBias | null;
  requestedLanguage?: string | null;
  requestedRegion?: string | null;
};

const LOCATION_BIAS_RADIUS_METERS = 50_000;
// 장소 종류를 받지 않으면 업체·시설 전체를 찾는다.
// 렌더할 때마다 새 배열을 만들면 검색창을 다시 만들게 되므로 상수로 둔다
const DEFAULT_PLACE_TYPES = ["establishment"];

function extractLatLng(location: PlaceLike["location"]): { lat?: number; lng?: number } {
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

function extractPlaceName(place: PlaceLike): string {
  const displayName = String(place.displayName ?? "").trim();
  if (displayName) {
    return displayName;
  }
  return String(place.formattedAddress ?? place.id ?? "").trim();
}

function resolveAutocompleteInputValue(
  widget: PlaceAutocompleteWidgetElement,
  event?: KeyboardEvent
): string {
  const widgetValue = String(widget.value ?? "").trim();
  if (widgetValue) {
    return widgetValue;
  }

  if (event && typeof event.composedPath === "function") {
    const path = event.composedPath();
    for (const node of path) {
      if (!(node instanceof HTMLInputElement)) {
        continue;
      }
      const value = node.value.trim();
      if (value) {
        return value;
      }
    }
  }

  return "";
}

async function resolveLocationBiasCenter(query: string): Promise<google.maps.LatLngLiteral | undefined> {
  const normalizedQuery = toMapSearchDestination(query).trim();
  if (!normalizedQuery) {
    return undefined;
  }
  if (typeof window === "undefined") {
    return undefined;
  }

  const maps = window.google?.maps;
  if (!maps?.Geocoder) {
    return undefined;
  }

  const center = await new Promise<google.maps.LatLngLiteral | null>((resolve) => {
    const geocoder = new maps.Geocoder();
    geocoder.geocode({ address: `일본 ${normalizedQuery}` }, (results, status) => {
      if (status !== "OK" || !results || results.length === 0) {
        resolve(null);
        return;
      }
      const location = results[0].geometry?.location;
      if (!location) {
        resolve(null);
        return;
      }
      resolve({
        lat: location.lat(),
        lng: location.lng()
      });
    });
  });

  if (!center) {
    return undefined;
  }

  return center;
}

export default function PlaceAutocompleteInput({
  className,
  placeholder = "장소 검색 후 선택",
  placeTypes = DEFAULT_PLACE_TYPES,
  locationBiasQuery = "",
  clearOnSelect,
  onSelectPlace
}: PlaceAutocompleteInputProps) {
  const widgetHostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const lastSelectionRef = useRef<{ name: string; timestamp: number } | null>(null);
  const onSelectPlaceRef = useRef(onSelectPlace);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();

  useEffect(() => {
    onSelectPlaceRef.current = onSelectPlace;
  }, [onSelectPlace]);

  async function emitSelectedPlace(place: PlaceLike, widget: PlaceAutocompleteWidgetElement) {
    const placeId = String(place.id ?? "").trim();
    if (!placeId) {
      return;
    }

    if ((!place.displayName && !place.formattedAddress) || !place.location) {
      try {
        // 장소 종류(types)는 이름(Pro)보다 낮은 등급이라 같이 받아도 요금 등급은 그대로다
        await place.fetchFields?.({
          fields: ["displayName", "formattedAddress", "location", "types"]
        });
      } catch {
        // Keep going with available fields.
      }
    }

    const placeName = extractPlaceName(place);
    if (!placeName) {
      return;
    }

    const now = Date.now();
    if (
      lastSelectionRef.current &&
      lastSelectionRef.current.name === placeName &&
      now - lastSelectionRef.current.timestamp < 400
    ) {
      return;
    }
    lastSelectionRef.current = { name: placeName, timestamp: now };
    const { lat, lng } = extractLatLng(place.location);
    onSelectPlaceRef.current({
      placeName,
      placeId,
      lat,
      lng,
      address: String(place.formattedAddress ?? "").trim() || undefined,
      types: place.types ?? []
    });
    if (clearOnSelect) {
      widget.value = "";
    }
  }

  useEffect(() => {
    let disposed = false;
    let widgetElement: HTMLElement | null = null;
    let selectHandler: ((event: Event) => void) | null = null;
    let errorHandler: (() => void) | null = null;
    let keydownHandler: ((event: KeyboardEvent) => void) | null = null;
    let enterSelectionInFlight = false;

    async function mountWidgetAutocomplete() {
      if (!widgetHostRef.current) {
        return;
      }

      if (!apiKey) {
        setError("VITE_GOOGLE_MAPS_API_KEY is missing.");
        return;
      }

      setError(null);
      const loader = getGoogleMapsLoader(apiKey);
      await loader.load();
      const placesLibrary = await google.maps.importLibrary("places");
      if (disposed || !widgetHostRef.current) {
        return;
      }
      const biasCenter = await resolveLocationBiasCenter(locationBiasQuery);
      if (disposed || !widgetHostRef.current) {
        return;
      }
      const locationBias = biasCenter
        ? ({
            center: biasCenter,
            radius: LOCATION_BIAS_RADIUS_METERS
          } satisfies google.maps.CircleLiteral)
        : undefined;

      const PlaceAutocompleteCtor = (
        placesLibrary as unknown as {
          PlaceAutocompleteElement?: new (options?: {
            placeholder?: string;
            includedPrimaryTypes?: string[];
            locationBias?: google.maps.CircleLiteral;
            requestedLanguage?: string;
          }) => HTMLElement;
        }
      ).PlaceAutocompleteElement;

      if (!PlaceAutocompleteCtor) {
        setError("Google place widget is unavailable in this browser.");
        return;
      }

      const widget = new PlaceAutocompleteCtor({
        placeholder,
        includedPrimaryTypes: placeTypes,
        locationBias,
        requestedLanguage: "ko"
      });
      widget.classList.add("place-autocomplete-widget");
      widgetHostRef.current.appendChild(widget);
      widgetElement = widget;
      const widgetWithApi = widget as PlaceAutocompleteWidgetElement;
      const AutocompleteSuggestion = (
        placesLibrary as unknown as {
          AutocompleteSuggestion?: {
            fetchAutocompleteSuggestions: (
              autocompleteRequest: google.maps.places.AutocompleteRequest
            ) => Promise<{ suggestions: google.maps.places.AutocompleteSuggestion[] }>;
          };
        }
      ).AutocompleteSuggestion;

      selectHandler = (event: Event) => {
        const placePrediction = (event as Event & { placePrediction?: { toPlace?: () => PlaceLike } }).placePrediction;
        if (!placePrediction?.toPlace) {
          return;
        }
        const place = placePrediction.toPlace();
        void emitSelectedPlace(place, widgetWithApi);
      };

      errorHandler = () => {
        setError("Google place widget request failed.");
      };

      const selectFirstSuggestionByEnter = async (event: KeyboardEvent) => {
        const inputValue = resolveAutocompleteInputValue(widgetWithApi, event);
        if (!inputValue || enterSelectionInFlight) {
          return;
        }
        if (!AutocompleteSuggestion?.fetchAutocompleteSuggestions) {
          return;
        }

        enterSelectionInFlight = true;
        try {
          const request: google.maps.places.AutocompleteRequest = {
            input: inputValue,
            language: widgetWithApi.requestedLanguage ?? "ko"
          };
          const includedPrimaryTypes = (widgetWithApi.includedPrimaryTypes ?? []).filter(
            (type) => type.trim().length > 0
          );
          if (includedPrimaryTypes.length > 0) {
            request.includedPrimaryTypes = includedPrimaryTypes;
          }
          if (widgetWithApi.locationBias) {
            request.locationBias = widgetWithApi.locationBias;
          }
          const requestedRegion = (widgetWithApi.requestedRegion ?? "").trim();
          if (requestedRegion) {
            request.region = requestedRegion;
          }

          const response = await AutocompleteSuggestion.fetchAutocompleteSuggestions(request);
          const firstPrediction = response.suggestions[0]?.placePrediction;
          if (!firstPrediction) {
            return;
          }
          const place = firstPrediction.toPlace();
          await emitSelectedPlace(place, widgetWithApi);
        } catch {
          // Keep native behavior if fetching first suggestion fails.
        } finally {
          enterSelectionInFlight = false;
        }
      };

      keydownHandler = (event: KeyboardEvent) => {
        if (event.key !== "Enter") {
          return;
        }
        if (event.defaultPrevented || event.isComposing) {
          return;
        }
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
          return;
        }
        event.preventDefault();
        void selectFirstSuggestionByEnter(event);
      };

      widget.addEventListener("gmp-select", selectHandler);
      widget.addEventListener("gmp-error", errorHandler);
      widget.addEventListener("keydown", keydownHandler);
    }

    void mountWidgetAutocomplete().catch(() => {
      if (disposed) {
        return;
      }
      setError("Failed to initialize place autocomplete.");
    });

    return () => {
      disposed = true;
      if (widgetElement && selectHandler) {
        widgetElement.removeEventListener("gmp-select", selectHandler);
      }
      if (widgetElement && errorHandler) {
        widgetElement.removeEventListener("gmp-error", errorHandler);
      }
      if (widgetElement && keydownHandler) {
        widgetElement.removeEventListener("keydown", keydownHandler);
      }
      if (widgetElement?.parentNode) {
        widgetElement.parentNode.removeChild(widgetElement);
      }
      if (widgetHostRef.current) {
        widgetHostRef.current.innerHTML = "";
      }
    };
  }, [apiKey, locationBiasQuery, placeholder, placeTypes]);

  return (
    <div className={`place-autocomplete-shell is-widget ${className || ""}`}>
      <div ref={widgetHostRef} className="place-autocomplete-widget-host" />
      {error ? <p className="place-autocomplete-error">{error}</p> : null}
    </div>
  );
}
