import { useEffect, useRef, useState } from "react";

import { getGoogleMapsLoader } from "../lib/googleMapsLoader";

interface PlaceAutocompleteInputProps {
  className?: string;
  placeholder?: string;
  placeTypes?: string[];
  onSelectPlace: (place: { placeName: string; placeId: string; lat?: number; lng?: number }) => void;
}

export default function PlaceAutocompleteInput({
  className,
  placeholder = "장소 검색 후 선택",
  placeTypes = ["establishment"],
  onSelectPlace
}: PlaceAutocompleteInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const lastSelectionRef = useRef<{ name: string; timestamp: number } | null>(null);
  const onSelectPlaceRef = useRef(onSelectPlace);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();

  useEffect(() => {
    onSelectPlaceRef.current = onSelectPlace;
  }, [onSelectPlace]);

  useEffect(() => {
    let disposed = false;
    let placeChangedListener: google.maps.MapsEventListener | null = null;

    async function mountAutocomplete() {
      if (!inputRef.current) {
        return;
      }

      if (!apiKey) {
        setError("VITE_GOOGLE_MAPS_API_KEY가 없어 장소 자동완성을 사용할 수 없습니다.");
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

    void mountAutocomplete().catch((err: unknown) => {
      if (disposed) {
        return;
      }
      const message = err instanceof Error ? err.message : "장소 자동완성 로딩에 실패했습니다.";
      setError(message);
    });

    return () => {
      disposed = true;
      if (placeChangedListener) {
        placeChangedListener.remove();
      }
    };
  }, [apiKey, placeTypes]);

  return (
    <div className={`place-autocomplete-shell ${className || ""}`}>
      <input
        ref={inputRef}
        className="place-autocomplete-native-input"
        type="text"
        placeholder={placeholder}
        aria-label="장소 추가 입력"
        autoComplete="off"
      />
      {error ? <p className="place-autocomplete-error">{error}</p> : null}
    </div>
  );
}
