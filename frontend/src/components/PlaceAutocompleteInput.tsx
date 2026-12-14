import { useEffect, useRef, useState } from "react";

import { getGoogleMapsLoader } from "../lib/googleMapsLoader";
import { toMapSearchDestination } from "../lib/plannerHelpers";
import { fetchPlaceById, PLACE_LOAD_ERROR, type AutocompletePlace } from "../lib/selectedPlace";

interface PlaceAutocompleteInputProps {
  className?: string;
  placeholder?: string;
  placeTypes?: string[];
  locationBiasQuery?: string;
  onSelectPlace: (place: AutocompletePlace) => void;
}

// Places UI Kit의 Basic Place Autocomplete 검색 칸. 설치된 @types/google.maps에 없어서 쓰는 모양만 적는다
type BasicPlaceAutocompleteElement = HTMLElement & { placeholder: string };
type BasicPlaceAutocompleteConstructor = new (options: {
  includedPrimaryTypes: string[];
  locationBias?: google.maps.CircleLiteral;
  requestedLanguage: string;
}) => BasicPlaceAutocompleteElement;
// 후보를 고르면 장소 ID만 든 장소가 온다
type PlaceSelectEvent = Event & { place: google.maps.places.Place };

const LOCATION_BIAS_RADIUS_METERS = 50_000;
// 장소 종류를 받지 않으면 업체·시설 전체를 찾는다.
// 렌더할 때마다 새 배열을 만들면 검색창을 다시 만들게 되므로 상수로 둔다
const DEFAULT_PLACE_TYPES = ["establishment"];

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

// 장소 검색 칸. 후보를 고르면 장소 ID로 이름·주소·좌표·종류를 따로 받아 넘긴다.
// 타이핑 요청은 따로 세지 않고 세션 단위로 매겨진다(Places UI Kit - Autocomplete per Session).
// 후보는 마우스나 화살표+Enter로 고른다. 후보를 고르지 않고 Enter만 누르면 아무것도 고르지 않고 목록도 그대로 둔다.
// 고르면 칸이 스스로 비워진다
export default function PlaceAutocompleteInput({
  className,
  placeholder = "장소 검색 후 선택",
  placeTypes = DEFAULT_PLACE_TYPES,
  locationBiasQuery = "",
  onSelectPlace
}: PlaceAutocompleteInputProps) {
  const widgetHostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const onSelectPlaceRef = useRef(onSelectPlace);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();

  useEffect(() => {
    onSelectPlaceRef.current = onSelectPlace;
  }, [onSelectPlace]);

  // 고른 장소의 정보를 받아 넘긴다. 받지 못하면 칸 아래에 알린다
  async function selectPlace(placeId: string) {
    setError(null);
    const place = await fetchPlaceById(placeId);
    if (!place) {
      setError(PLACE_LOAD_ERROR);
      return;
    }
    onSelectPlaceRef.current(place);
  }

  useEffect(() => {
    let disposed = false;
    let widgetElement: HTMLElement | null = null;
    let selectHandler: ((event: Event) => void) | null = null;
    let errorHandler: (() => void) | null = null;
    let keydownHandler: ((event: KeyboardEvent) => void) | null = null;
    let inputHandler: (() => void) | null = null;
    // ↑·↓로 후보를 고른 상태인지. 칸 안쪽은 닫혀 있어 볼 수 없으므로 누른 키로 짐작한다
    let candidateHighlighted = false;

    async function mountWidgetAutocomplete() {
      if (!widgetHostRef.current) {
        return;
      }

      if (!apiKey) {
        setError("지도 키(VITE_GOOGLE_MAPS_API_KEY)가 없어 장소 검색을 불러오지 못했어요.");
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

      const { BasicPlaceAutocompleteElement } = placesLibrary as unknown as {
        BasicPlaceAutocompleteElement: BasicPlaceAutocompleteConstructor;
      };
      const widget = new BasicPlaceAutocompleteElement({
        includedPrimaryTypes: placeTypes,
        locationBias,
        requestedLanguage: "ko"
      });
      widget.placeholder = placeholder;
      widget.classList.add("place-autocomplete-widget");
      widgetHostRef.current.appendChild(widget);
      widgetElement = widget;

      selectHandler = (event: Event) => {
        candidateHighlighted = false;
        void selectPlace((event as PlaceSelectEvent).place.id);
      };

      // 검색 칸이 후보를 받아 오다 실패했을 때
      errorHandler = () => {
        setError("장소를 검색하지 못했어요. 잠시 후 다시 시도해 주세요.");
      };

      // 후보를 고르지 않고 누른 Enter는 칸 안쪽에 닿기 전에 막는다. 닿으면 아무것도 고르지 않고 목록만 닫고,
      // 닫힌 목록은 글자를 고치기 전까지 다시 열리지 않는다. 안쪽보다 먼저 받도록 캡처 단계에서 듣는다
      keydownHandler = (event: KeyboardEvent) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          candidateHighlighted = true;
        } else if (event.key === "Escape") {
          candidateHighlighted = false;
        } else if (event.key === "Enter" && !candidateHighlighted) {
          event.stopPropagation();
        }
      };

      // 글자를 고치면 후보 목록이 바뀌므로 고른 상태를 푼다
      inputHandler = () => {
        candidateHighlighted = false;
      };

      widget.addEventListener("gmp-select", selectHandler);
      widget.addEventListener("gmp-error", errorHandler);
      widget.addEventListener("keydown", keydownHandler, true);
      widget.addEventListener("input", inputHandler);
    }

    void mountWidgetAutocomplete().catch(() => {
      if (disposed) {
        return;
      }
      setError("장소 검색을 불러오지 못했어요. 잠시 후 새로고침해 주세요.");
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
        widgetElement.removeEventListener("keydown", keydownHandler, true);
      }
      if (widgetElement && inputHandler) {
        widgetElement.removeEventListener("input", inputHandler);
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
