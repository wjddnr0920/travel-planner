import { useEffect, useMemo, useRef, useState } from "react";

import { listAirportDirectory } from "../../api";
import AirportPickerDrawer, { type AirportOption, type AirportSelectionTarget } from "../../components/AirportPickerDrawer";
import HotelPickerDrawer, { type HotelOption } from "../../components/HotelPickerDrawer";
import type {
  AirportDirectoryFocusRequest,
  AirportDirectoryMapPoint,
  FocusedHotelRequest,
  SelectedHotelMapPoint
} from "../../components/googlePlanMap/types";
import { toAirportOptions } from "../../lib/plannerHelpers";
import { PLACE_LOAD_ERROR, toSelectedPlace } from "../../lib/selectedPlace";
import type { SelectedPlace, TripItinerary } from "../../types";

// drawer에서 고른 숙소·공항으로 바꿀 일정 문서 칸
export type AnchorChange = Partial<Pick<TripItinerary, "hotel" | "arrival_airport" | "departure_airport">>;

// drawer를 닫았을 때 지도에 보여 줄 숙소 후보(매번 새 배열을 만들면 지도가 마커를 다시 그린다)
const NO_HOTEL_POINTS: SelectedHotelMapPoint[] = [];

interface PlaceAnchorPickersOptions {
  prefecture: string;
  // 직접 일정에서 아직 고르지 않았으면 null
  hotel: SelectedPlace | null;
  arrivalAirport: SelectedPlace | null;
  departureAirport: SelectedPlace | null;
  // 숙소 선택 창에 보여 줄 AI 추천 숙박 권역 이름. 직접 일정은 null
  hotelArea: string | null;
  onChange: (change: AnchorChange) => void;
  onError: (message: string) => void;
  // drawer를 열 때 부른다(지도의 전체 일정 보기를 끄고 고른 날 보기로 돌아간다)
  onOpen: () => void;
}

// 숙소·공항을 바꾸는 drawer와 지도 연동. drawer를 연 동안 지도에 숙소 후보나 공항 목록을 보여 주고,
// 지도에서 공항을 눌러 고를 수도 있다
export function usePlaceAnchorPickers({
  prefecture,
  hotel,
  arrivalAirport,
  departureAirport,
  hotelArea,
  onChange,
  onError,
  onOpen
}: PlaceAnchorPickersOptions) {
  const [hotelPickerOpen, setHotelPickerOpen] = useState(false);
  const [airportPickerOpen, setAirportPickerOpen] = useState(false);
  // 입국·출국 중 어느 공항을 고르는지. 창이 닫히는 동안 제목이 바뀌지 않게 닫아도 그대로 둔다
  const [airportTarget, setAirportTarget] = useState<AirportSelectionTarget>("arrival");
  const [airportOptions, setAirportOptions] = useState<AirportOption[] | null>(null);
  const [airportLoading, setAirportLoading] = useState(false);
  const [airportLoadError, setAirportLoadError] = useState<string | null>(null);
  // 공항 목록을 불러오지 못해 다시 불러올 때마다 늘린다
  const [airportLoadAttempt, setAirportLoadAttempt] = useState(0);
  const [previewHotels, setPreviewHotels] = useState<SelectedHotelMapPoint[]>([]);
  const [focusedHotel, setFocusedHotel] = useState<FocusedHotelRequest | null>(null);
  const [focusedAirport, setFocusedAirport] = useState<AirportDirectoryFocusRequest | null>(null);
  const [mapSelectedAirport, setMapSelectedAirport] = useState<{ requestId: number; code: string } | null>(null);
  // 같은 장소를 다시 보여 달라는 요청도 지도가 알아보도록 요청마다 번호를 올린다
  const mapRequestIdRef = useRef(0);

  // 공항 선택 창을 처음 열 때 공항 목록을 불러온다. 여행 지역에 맞는 공항을 추천으로 표시한다
  useEffect(() => {
    if (!airportPickerOpen || airportOptions !== null) {
      return;
    }

    const controller = new AbortController();
    setAirportLoading(true);
    setAirportLoadError(null);
    listAirportDirectory(controller.signal)
      .then((rows) => toAirportOptions(rows, prefecture, controller.signal))
      .then((options) => {
        setAirportOptions(options);
        setAirportLoading(false);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setAirportLoadError(error instanceof Error ? error.message : "공항 목록을 불러오지 못했어요.");
        setAirportLoading(false);
      });

    return () => controller.abort();
  }, [airportPickerOpen, airportOptions, prefecture, airportLoadAttempt]);

  // 지도에 찍는 공항: 자리와 구글 장소 ID(누르면 장소 카드)가 있는 공항
  const airportDirectoryPoints = useMemo<AirportDirectoryMapPoint[]>(
    () =>
      (airportOptions ?? []).flatMap((airport) =>
        typeof airport.lat === "number" && typeof airport.lng === "number" && airport.googlePlaceId
          ? [
              {
                id: airport.code,
                code: airport.code,
                name: airport.nameKo,
                placeId: airport.googlePlaceId,
                lat: airport.lat,
                lng: airport.lng,
                recommended: airport.recommended === true
              }
            ]
          : []
      ),
    [airportOptions]
  );

  const currentAirport = airportTarget === "arrival" ? arrivalAirport : departureAirport;

  function nextMapRequestId(): number {
    mapRequestIdRef.current += 1;
    return mapRequestIdRef.current;
  }

  // drawer에서 고른 숙소 후보를 지도에 찍고 그곳으로 옮긴다
  function focusHotel(option: HotelOption) {
    if (typeof option.lat !== "number" || typeof option.lng !== "number") {
      return;
    }
    const point = { placeId: option.placeId, placeName: option.name, lat: option.lat, lng: option.lng };
    setPreviewHotels((current) => [...current.filter((item) => item.placeId !== point.placeId), point]);
    setFocusedHotel({ ...point, requestId: nextMapRequestId() });
  }

  function confirmHotel(option: HotelOption) {
    setHotelPickerOpen(false);
    const selected = toSelectedPlace({
      placeName: option.name,
      placeId: option.placeId,
      lat: option.lat,
      lng: option.lng,
      address: option.address
    });
    if (!selected) {
      onError(PLACE_LOAD_ERROR);
      return;
    }
    onChange({ hotel: selected });
  }

  function focusAirport(option: AirportOption) {
    if (typeof option.lat !== "number" || typeof option.lng !== "number" || !option.googlePlaceId) {
      return;
    }
    setFocusedAirport({
      requestId: nextMapRequestId(),
      id: option.code,
      code: option.code,
      name: option.nameKo,
      placeId: option.googlePlaceId,
      lat: option.lat,
      lng: option.lng
    });
  }

  function closeAirportPicker() {
    setAirportPickerOpen(false);
    setMapSelectedAirport(null);
  }

  function confirmAirport(option: AirportOption, { syncBothAirports }: { syncBothAirports: boolean }) {
    const targets: AirportSelectionTarget[] = syncBothAirports ? ["arrival", "departure"] : [airportTarget];
    closeAirportPicker();

    const selected = toSelectedPlace({
      placeName: option.nameKo,
      placeId: option.googlePlaceId ?? "",
      lat: option.lat,
      lng: option.lng,
      address: option.address
    });
    if (!selected) {
      onError(PLACE_LOAD_ERROR);
      return;
    }
    onChange({
      ...(targets.includes("arrival") ? { arrival_airport: selected } : {}),
      ...(targets.includes("departure") ? { departure_airport: selected } : {})
    });
  }

  return {
    isOpen: hotelPickerOpen || airportPickerOpen,
    openHotelPicker() {
      onOpen();
      closeAirportPicker();
      setPreviewHotels([]);
      setHotelPickerOpen(true);
    },
    openAirportPicker(target: AirportSelectionTarget) {
      onOpen();
      setHotelPickerOpen(false);
      setMapSelectedAirport(null);
      setAirportTarget(target);
      setAirportPickerOpen(true);
    },
    // 창을 연 채 지도에서 숙소나 공항을 정했거나 [도움말]을 눌렀을 때
    close() {
      setHotelPickerOpen(false);
      closeAirportPicker();
    },
    drawers: (
      <>
        <AirportPickerDrawer
          open={airportPickerOpen}
          target={airportTarget}
          airports={airportOptions ?? []}
          loading={airportLoading}
          errorMessage={airportLoadError}
          onReload={() => setAirportLoadAttempt((attempt) => attempt + 1)}
          selectedAirportCode={airportOptions?.find((option) => option.googlePlaceId === currentAirport?.place_id)?.code}
          mapSelectedAirport={mapSelectedAirport}
          currentAirportName={currentAirport?.place_name}
          onClose={closeAirportPicker}
          onConfirm={confirmAirport}
          onFocusAirportOnMap={focusAirport}
        />
        <HotelPickerDrawer
          open={hotelPickerOpen}
          currentHotelName={hotel?.place_name}
          hotelArea={hotelArea}
          locationBiasQuery={prefecture}
          onClose={() => setHotelPickerOpen(false)}
          onConfirm={confirmHotel}
          onFocusHotelOnMap={focusHotel}
        />
      </>
    ),
    // 지도에 넘길 값: 공항 선택 창을 연 동안의 공항 목록, 숙소 선택 창을 연 동안의 숙소 후보
    mapProps: {
      airportDirectoryPoints,
      showAirportDirectory: airportPickerOpen,
      focusedAirport,
      onSelectAirportFromMap: (code: string) => setMapSelectedAirport({ requestId: nextMapRequestId(), code }),
      selectedHotelPoints: hotelPickerOpen ? previewHotels : NO_HOTEL_POINTS,
      focusedHotel
    }
  };
}
