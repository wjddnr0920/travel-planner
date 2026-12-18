import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useState } from "react";
import { X } from "lucide-react";

import { HOTEL_PLACE_TYPES } from "../lib/plannerHelpers";
import { useDrawerKeyboard } from "../lib/useDrawerKeyboard";
import DrawerPickFooter from "./DrawerPickFooter";
import PlaceAutocompleteInput from "./PlaceAutocompleteInput";
import { ANCHOR_META } from "./trip/TripStops";

export interface HotelOption {
  placeId: string;
  name: string;
  lat?: number;
  lng?: number;
  address?: string;
}

interface HotelPickerDrawerProps {
  open: boolean;
  selectedHotel?: HotelOption | null;
  currentHotelName?: string;
  // 지금 숙소 아래에 보여 주는 AI 추천 숙박 권역 이름. 직접 일정은 null
  hotelArea: string | null;
  locationBiasQuery?: string;
  onClose: () => void;
  onConfirm: (hotel: HotelOption) => void;
  onFocusHotelOnMap?: (hotel: HotelOption) => void;
}

const CLOSE_ANIMATION_MS = 220;

function canFocusOnMap(hotel: HotelOption | null, onFocusHotelOnMap?: (hotel: HotelOption) => void): boolean {
  return hotel !== null && typeof hotel.lat === "number" && typeof hotel.lng === "number" && Boolean(onFocusHotelOnMap);
}

function upsertHotelOption(hotels: HotelOption[], nextHotel: HotelOption): HotelOption[] {
  const placeId = nextHotel.placeId.trim();
  if (!placeId) {
    return hotels;
  }

  const existingIndex = hotels.findIndex((hotel) => hotel.placeId.trim() === placeId);
  if (existingIndex === -1) {
    return [...hotels, nextHotel];
  }

  const nextHotels = hotels.slice();
  nextHotels[existingIndex] = nextHotel;
  return nextHotels;
}

export default function HotelPickerDrawer({
  open,
  selectedHotel = null,
  currentHotelName,
  hotelArea,
  locationBiasQuery = "",
  onClose,
  onConfirm,
  onFocusHotelOnMap
}: HotelPickerDrawerProps) {
  const [isMounted, setIsMounted] = useState(open);
  const [isClosing, setIsClosing] = useState(false);
  const [draftHotels, setDraftHotels] = useState<HotelOption[]>([]);
  const [draftHotel, setDraftHotel] = useState<HotelOption | null>(null);
  // 검색 칸(Google 위젯)의 Esc는 후보 목록을 닫는 데 쓰이는데 목록이 열렸는지 알 수 없어서,
  // 검색 칸에서 누른 Esc로는 창을 닫지 않는다
  const keyboard = useDrawerKeyboard({
    open: open && isMounted,
    onClose,
    onEscape: (event) => event.target instanceof Element && event.target.closest("gmp-basic-place-autocomplete") !== null
  });

  useEffect(() => {
    if (open) {
      setIsMounted(true);
      setIsClosing(false);
      setDraftHotels([]);
      setDraftHotel(null);
      return;
    }

    if (!isMounted) {
      return;
    }

    setIsClosing(true);
    const timer = window.setTimeout(() => {
      setIsMounted(false);
      setIsClosing(false);
    }, CLOSE_ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [open, selectedHotel, isMounted]);

  if (!isMounted) {
    return null;
  }

  const currentHotelLabel = (currentHotelName ?? "").trim() || "아직 없음";
  const selectedDraftHotelPlaceId = draftHotel?.placeId.trim() ?? "";

  function selectDraftHotel(hotel: HotelOption) {
    setDraftHotel(hotel);
    if (!canFocusOnMap(hotel, onFocusHotelOnMap)) {
      return;
    }
    onFocusHotelOnMap?.(hotel);
  }

  function handleHotelCardKeyDown(event: ReactKeyboardEvent<HTMLDivElement>, hotel: HotelOption) {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }
    event.preventDefault();
    selectDraftHotel(hotel);
  }

  return (
    <div className={`airport-drawer-root ${isClosing ? "is-closing" : "is-open"}`} role="dialog" aria-modal="true" aria-label="숙소 선택">
      <button type="button" className="airport-drawer-backdrop" onClick={onClose} aria-label="숙소 선택 닫기" />
      <aside ref={keyboard.panelRef} className="airport-drawer-panel" onKeyDown={keyboard.onKeyDown}>
        <header className="airport-drawer-header">
          <div>
            <h3>숙소 선택</h3>
          </div>
          <button ref={keyboard.closeButtonRef} type="button" className="airport-drawer-close" onClick={onClose} aria-label="닫기">
            <X aria-hidden="true" />
          </button>
        </header>

        <div className="airport-drawer-current-airport" aria-live="polite">
          <span className="trip-anchor-icon trip-anchor-icon--hotel" aria-hidden="true">
            <img src={ANCHOR_META.hotel.icon} alt="" />
          </span>
          <div>
            <p className="airport-drawer-current-airport-text">
              지금 숙소 <strong>{currentHotelLabel}</strong>
            </p>
            {hotelArea ? (
              <p className="airport-drawer-current-note">
                AI 추천 숙박 권역 <strong>{hotelArea}</strong>
              </p>
            ) : null}
          </div>
        </div>

        <div className="airport-drawer-search-wrap">
          <PlaceAutocompleteInput
            className="place-autocomplete-shell--hotel"
            placeTypes={HOTEL_PLACE_TYPES}
            locationBiasQuery={locationBiasQuery}
            placeholder="숙소를 검색해서 고르세요"
            onSelectPlace={({ placeName, placeId, lat, lng, address }) => {
              const nextHotel: HotelOption = {
                placeId: placeId.trim(),
                name: placeName.trim(),
                lat,
                lng,
                address
              };
              setDraftHotels((prev) => upsertHotelOption(prev, nextHotel));
              setDraftHotel(nextHotel);
              onFocusHotelOnMap?.(nextHotel);
            }}
          />
        </div>

        <div className="airport-drawer-content">
          {draftHotels.length > 0 ? (
            <section className="airport-drawer-section" aria-label="검색한 숙소">
              <h4>검색한 숙소</h4>
              <ul className="airport-option-list">
                {draftHotels.map((hotel) => {
                  const placeId = hotel.placeId.trim();
                  const isSelected = selectedDraftHotelPlaceId === placeId;
                  return (
                    <li key={placeId || hotel.name}>
                      <div
                        role="button"
                        tabIndex={0}
                        className={`airport-option-card ${isSelected ? "is-selected" : ""}`}
                        onClick={() => selectDraftHotel(hotel)}
                        onKeyDown={(event) => handleHotelCardKeyDown(event, hotel)}
                      >
                        <h5>{hotel.name}</h5>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : (
            <section className="airport-drawer-empty">
              <p>숙소를 고른 다음 [숙소로 정하기]를 눌러 주세요.</p>
            </section>
          )}
        </div>

        {draftHotel ? (
          <DrawerPickFooter label="고른 숙소" name={draftHotel.name}>
            <button type="button" className="trip-primary-button" onClick={() => onConfirm(draftHotel)}>
              숙소로 정하기
            </button>
          </DrawerPickFooter>
        ) : null}
      </aside>
    </div>
  );
}
