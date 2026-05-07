import { useEffect, useRef, useState } from "react";

import { getGoogleMapsLoader } from "../lib/googleMapsLoader";

interface PlaceAutocompleteInputProps {
  className?: string;
  placeholder?: string;
  placeTypes?: string[];
  variant?: "legacy" | "placeWidget";
  onSelectPlace: (place: { placeName: string; placeId: string; lat?: number; lng?: number }) => void;
}

type PlaceLike = {
  id?: string;
  displayName?: string;
  formattedAddress?: string;
  location?: google.maps.LatLng | google.maps.LatLngLiteral | null;
  fetchFields?: (request: { fields: string[] }) => Promise<void>;
};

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

export default function PlaceAutocompleteInput({
  className,
  placeholder = "장소 검색 후 선택",
  placeTypes = ["establishment"],
  variant = "legacy",
  onSelectPlace
}: PlaceAutocompleteInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const widgetHostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [useLegacyFallback, setUseLegacyFallback] = useState(false);
  const lastSelectionRef = useRef<{ name: string; timestamp: number } | null>(null);
  const onSelectPlaceRef = useRef(onSelectPlace);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
  const useLegacy = variant === "legacy" || useLegacyFallback;

  useEffect(() => {
    onSelectPlaceRef.current = onSelectPlace;
  }, [onSelectPlace]);

  useEffect(() => {
    if (variant === "legacy") {
      return;
    }
    setUseLegacyFallback(false);
  }, [variant]);

  async function emitSelectedPlace(place: PlaceLike) {
    const placeId = String(place.id ?? "").trim();
    if (!placeId) {
      return;
    }

    if ((!place.displayName && !place.formattedAddress) || !place.location) {
      try {
        await place.fetchFields?.({
          fields: ["displayName", "formattedAddress", "location"]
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
      lng
    });
  }

  useEffect(() => {
    if (useLegacy) {
      return;
    }

    let disposed = false;
    let widgetElement: HTMLElement | null = null;
    let selectHandler: ((event: Event) => void) | null = null;
    let errorHandler: (() => void) | null = null;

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

      const PlaceAutocompleteCtor = (
        placesLibrary as unknown as {
          PlaceAutocompleteElement?: new (options?: {
            placeholder?: string;
            includedPrimaryTypes?: string[];
            requestedLanguage?: string;
          }) => HTMLElement;
        }
      ).PlaceAutocompleteElement;

      if (!PlaceAutocompleteCtor) {
        setUseLegacyFallback(true);
        return;
      }

      const widget = new PlaceAutocompleteCtor({
        placeholder,
        includedPrimaryTypes: placeTypes,
        requestedLanguage: "ko"
      });
      widget.classList.add("place-autocomplete-widget");
      widgetHostRef.current.appendChild(widget);
      widgetElement = widget;

      selectHandler = (event: Event) => {
        const placePrediction = (event as Event & { placePrediction?: { toPlace?: () => PlaceLike } }).placePrediction;
        if (!placePrediction?.toPlace) {
          return;
        }
        const place = placePrediction.toPlace();
        void emitSelectedPlace(place);
      };

      errorHandler = () => {
        setError("Google place widget request failed.");
      };

      widget.addEventListener("gmp-select", selectHandler);
      widget.addEventListener("gmp-error", errorHandler);
    }

    void mountWidgetAutocomplete().catch(() => {
      if (disposed) {
        return;
      }
      setUseLegacyFallback(true);
    });

    return () => {
      disposed = true;
      if (widgetElement && selectHandler) {
        widgetElement.removeEventListener("gmp-select", selectHandler);
      }
      if (widgetElement && errorHandler) {
        widgetElement.removeEventListener("gmp-error", errorHandler);
      }
      if (widgetElement?.parentNode) {
        widgetElement.parentNode.removeChild(widgetElement);
      }
      if (widgetHostRef.current) {
        widgetHostRef.current.innerHTML = "";
      }
    };
  }, [apiKey, placeholder, placeTypes, useLegacy]);

  useEffect(() => {
    if (!useLegacy) {
      return;
    }

    let disposed = false;
    let placeChangedListener: google.maps.MapsEventListener | null = null;

    async function mountLegacyAutocomplete() {
      if (!inputRef.current) {
        return;
      }

      if (!apiKey) {
        setError("VITE_GOOGLE_MAPS_API_KEY is missing.");
        return;
      }

      setError(null);
      const loader = getGoogleMapsLoader(apiKey);
      await loader.load();
      await google.maps.importLibrary("places");

      if (disposed || !inputRef.current) {
        return;
      }

      const autocomplete = new google.maps.places.Autocomplete(inputRef.current, {
        fields: ["name", "formatted_address", "place_id", "geometry"],
        types: placeTypes
      });
      placeChangedListener = autocomplete.addListener("place_changed", () => {
        const place = autocomplete.getPlace();
        const placeName = (place.name || place.formatted_address || "").trim();
        const placeId = (place.place_id || "").trim();
        if (!placeName || !placeId) {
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
        const location = place.geometry?.location;
        const lat = location?.lat();
        const lng = location?.lng();
        onSelectPlaceRef.current({
          placeName,
          placeId,
          lat: typeof lat === "number" ? lat : undefined,
          lng: typeof lng === "number" ? lng : undefined
        });

        if (inputRef.current) {
          inputRef.current.value = "";
        }
      });
    }

    void mountLegacyAutocomplete().catch((err: unknown) => {
      if (disposed) {
        return;
      }
      const message = err instanceof Error ? err.message : "Failed to initialize place autocomplete.";
      setError(message);
    });

    return () => {
      disposed = true;
      if (placeChangedListener) {
        placeChangedListener.remove();
      }
    };
  }, [apiKey, placeTypes, useLegacy]);

  const modeClassName = useLegacy ? "is-legacy" : "is-widget";

  return (
    <div className={`place-autocomplete-shell ${modeClassName} ${className || ""}`}>
      {useLegacy ? (
        <input
          ref={inputRef}
          className="place-autocomplete-native-input"
          type="text"
          placeholder={placeholder}
          aria-label="장소 추가 입력"
          autoComplete="off"
        />
      ) : (
        <div ref={widgetHostRef} className="place-autocomplete-widget-host" />
      )}
      {error ? <p className="place-autocomplete-error">{error}</p> : null}
    </div>
  );
}
