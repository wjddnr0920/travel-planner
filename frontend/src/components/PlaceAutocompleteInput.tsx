import { useEffect, useRef, useState } from "react";

import { getGoogleMapsLoader } from "../lib/googleMapsLoader";

interface PlaceAutocompleteInputProps {
  className?: string;
  placeholder?: string;
  onSelectPlace: (placeName: string) => void;
}

export default function PlaceAutocompleteInput({
  className,
  placeholder = "장소 검색 후 선택",
  onSelectPlace
}: PlaceAutocompleteInputProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const lastSelectionRef = useRef<{ name: string; timestamp: number } | null>(null);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();

  useEffect(() => {
    let disposed = false;
    let node: HTMLElement | null = null;

    async function mountAutocomplete() {
      if (!mountRef.current) {
        return;
      }

      mountRef.current.innerHTML = "";

      if (!apiKey) {
        setError("VITE_GOOGLE_MAPS_API_KEY가 없어 장소 자동완성을 사용할 수 없습니다.");
        return;
      }

      setError(null);

      const loader = getGoogleMapsLoader(apiKey);
      await loader.load();
      const places = (await google.maps.importLibrary("places")) as google.maps.PlacesLibrary & {
        PlaceAutocompleteElement?: typeof google.maps.places.PlaceAutocompleteElement;
      };

      if (disposed || !mountRef.current) {
        return;
      }

      if (!places.PlaceAutocompleteElement) {
        setError("현재 환경에서 Place Autocomplete UI를 불러오지 못했습니다.");
        return;
      }

      const autocompleteElement = new places.PlaceAutocompleteElement({
        requestedLanguage: "ko",
        requestedRegion: "kr"
      });

      autocompleteElement.classList.add("place-autocomplete-element");
      autocompleteElement.setAttribute("aria-label", "장소 자동완성 입력");
      if (placeholder) {
        autocompleteElement.setAttribute("placeholder", placeholder);
      }

      const handlePlaceSelect = async (rawEvent: Event) => {
        const event = rawEvent as google.maps.places.PlaceAutocompletePlaceSelectEvent;
        const place = event.place;
        if (!place) {
          return;
        }

        await place.fetchFields({
          fields: ["displayName", "formattedAddress"]
        });

        const placeName = (place.displayName || place.formattedAddress || "").trim();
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
        onSelectPlace(placeName);

        const valueCarrier = autocompleteElement as unknown as { value?: string };
        if (typeof valueCarrier.value === "string") {
          valueCarrier.value = "";
        }
      };

      autocompleteElement.addEventListener("gmp-placeselect", handlePlaceSelect as EventListener);
      autocompleteElement.addEventListener("gmp-select", handlePlaceSelect as EventListener);
      mountRef.current.appendChild(autocompleteElement);
      node = autocompleteElement;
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
      if (node && node.parentNode) {
        node.parentNode.removeChild(node);
      }
    };
  }, [apiKey, onSelectPlace, placeholder]);

  return (
    <div className={`place-autocomplete-shell ${className || ""}`}>
      <div ref={mountRef} />
      {error ? <p className="place-autocomplete-error">{error}</p> : null}
    </div>
  );
}
