import { useEffect, useRef, useState } from "react";

import { getGoogleMapsLoader } from "../lib/googleMapsLoader";
import { toMapSearchDestination } from "../lib/plannerHelpers";

export interface PlacesUiKitAutocompleteSelection {
  placeId: string;
}

interface PlacesUiKitAutocompleteInputProps {
  className?: string;
  includedPrimaryTypes?: string[];
  includedRegionCodes?: string[];
  locationBiasQuery?: string;
  placeholder?: string;
  onSelectPlace?: (place: PlacesUiKitAutocompleteSelection) => void;
}

type BasicPlaceAutocompleteElement = HTMLElement & {
  description?: string;
  includedPrimaryTypes?: string[];
  includedRegionCodes?: string[];
  locationBias?: google.maps.places.LocationBias | null;
  placeholder?: string;
  requestedLanguage?: string;
  requestedRegion?: string;
};

type BasicPlaceAutocompleteElementOptions = {
  description?: string;
  includedPrimaryTypes?: string[];
  includedRegionCodes?: string[];
  locationBias?: google.maps.places.LocationBias;
  placeholder?: string;
  requestedLanguage?: string;
  requestedRegion?: string;
};

type PlacesUiKitLibrary = {
  BasicPlaceAutocompleteElement?: new (
    options?: BasicPlaceAutocompleteElementOptions
  ) => BasicPlaceAutocompleteElement;
};

type BasicPlaceAutocompleteSelectEvent = Event & {
  place?: {
    id?: string | null;
  };
};

const DEFAULT_INCLUDED_REGION_CODES = ["jp"];
const DEFAULT_INCLUDED_PRIMARY_TYPES: string[] = [];
const LOCATION_BIAS_RADIUS_METERS = 50_000;

function normalizeOptionList(values: string[]): string[] {
  return values.map((value) => value.trim()).filter((value) => value.length > 0);
}

function buildJapanBiasQuery(query: string): string {
  const normalizedQuery = toMapSearchDestination(query).trim();
  if (!normalizedQuery) {
    return "";
  }
  return normalizedQuery.startsWith("일본") ? normalizedQuery : `일본 ${normalizedQuery}`;
}

async function resolveLocationBias(query: string): Promise<google.maps.places.LocationBias | undefined> {
  const address = buildJapanBiasQuery(query);
  if (!address || typeof window === "undefined") {
    return undefined;
  }

  const maps = window.google?.maps;
  if (!maps?.Geocoder) {
    return undefined;
  }

  const center = await new Promise<google.maps.LatLngLiteral | null>((resolve) => {
    const geocoder = new maps.Geocoder();
    geocoder.geocode({ address }, (results, status) => {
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

  return {
    center,
    radius: LOCATION_BIAS_RADIUS_METERS
  };
}

export default function PlacesUiKitAutocompleteInput({
  className = "",
  includedPrimaryTypes = DEFAULT_INCLUDED_PRIMARY_TYPES,
  includedRegionCodes = DEFAULT_INCLUDED_REGION_CODES,
  locationBiasQuery = "",
  placeholder = "Google 지도 검색",
  onSelectPlace
}: PlacesUiKitAutocompleteInputProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const onSelectPlaceRef = useRef(onSelectPlace);
  const [error, setError] = useState<string | null>(null);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();

  useEffect(() => {
    onSelectPlaceRef.current = onSelectPlace;
  }, [onSelectPlace]);

  useEffect(() => {
    let disposed = false;
    let autocompleteElement: BasicPlaceAutocompleteElement | null = null;
    let selectHandler: ((event: Event) => void) | null = null;
    let errorHandler: (() => void) | null = null;

    async function mountAutocomplete() {
      if (!hostRef.current) {
        return;
      }

      if (!apiKey) {
        setError("VITE_GOOGLE_MAPS_API_KEY is missing.");
        return;
      }

      setError(null);
      const loader = getGoogleMapsLoader(apiKey);
      await loader.load();
      const placesLibrary = (await google.maps.importLibrary("places")) as unknown as PlacesUiKitLibrary;
      if (disposed || !hostRef.current) {
        return;
      }

      const BasicPlaceAutocompleteCtor = placesLibrary.BasicPlaceAutocompleteElement;
      if (!BasicPlaceAutocompleteCtor) {
        setError("Places UI Kit autocomplete is unavailable.");
        return;
      }

      const normalizedPrimaryTypes = normalizeOptionList(includedPrimaryTypes);
      const normalizedRegionCodes = normalizeOptionList(includedRegionCodes);
      const locationBias = await resolveLocationBias(locationBiasQuery);
      if (disposed || !hostRef.current) {
        return;
      }

      const autocomplete = new BasicPlaceAutocompleteCtor({
        description: placeholder,
        includedPrimaryTypes: normalizedPrimaryTypes.length > 0 ? normalizedPrimaryTypes : undefined,
        includedRegionCodes: normalizedRegionCodes.length > 0 ? normalizedRegionCodes : undefined,
        locationBias,
        placeholder,
        requestedLanguage: "ko",
        requestedRegion: "jp"
      });

      autocomplete.classList.add("places-ui-kit-autocomplete-element");
      autocompleteElement = autocomplete;

      selectHandler = (event: Event) => {
        const placeId = String((event as BasicPlaceAutocompleteSelectEvent).place?.id ?? "").trim();
        if (!placeId) {
          return;
        }
        onSelectPlaceRef.current?.({ placeId });
      };

      errorHandler = () => {
        setError("Places UI Kit autocomplete request failed.");
      };

      autocomplete.addEventListener("gmp-select", selectHandler);
      autocomplete.addEventListener("gmp-error", errorHandler);
      hostRef.current.appendChild(autocomplete);
    }

    void mountAutocomplete().catch(() => {
      if (disposed) {
        return;
      }
      setError("Failed to initialize Places UI Kit autocomplete.");
    });

    return () => {
      disposed = true;
      if (autocompleteElement && selectHandler) {
        autocompleteElement.removeEventListener("gmp-select", selectHandler);
      }
      if (autocompleteElement && errorHandler) {
        autocompleteElement.removeEventListener("gmp-error", errorHandler);
      }
      if (autocompleteElement?.parentNode) {
        autocompleteElement.parentNode.removeChild(autocompleteElement);
      }
      if (hostRef.current) {
        hostRef.current.innerHTML = "";
      }
    };
  }, [apiKey, includedPrimaryTypes, includedRegionCodes, locationBiasQuery, placeholder]);

  return (
    <div className={`places-ui-kit-autocomplete-shell ${className}`.trim()}>
      <div ref={hostRef} className="places-ui-kit-autocomplete-host" />
      {error ? <p className="places-ui-kit-autocomplete-error">{error}</p> : null}
    </div>
  );
}
