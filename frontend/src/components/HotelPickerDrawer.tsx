import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useState } from "react";

import hotelIcon from "../assets/hotel-panel.svg";
import markerMapIcon from "../assets/marker/marker-map.svg";
import rightArrowIcon from "../assets/right-arrow.svg";
import { HOTEL_PLACE_TYPES } from "../lib/plannerHelpers";
import { useDrawerKeyboard } from "../lib/useDrawerKeyboard";
import PlaceAutocompleteInput from "./PlaceAutocompleteInput";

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
  // 지금 숙소 아래에 보여 주는 AI 추천 숙박 권역 설명. 직접 일정은 null
  areaNote: string | null;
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
  areaNote,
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

  const currentHotelLabel = (currentHotelName ?? "").trim() || "미선택";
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
            <img className="airport-drawer-close-icon" src={rightArrowIcon} alt="" aria-hidden="true" />
          </button>
        </header>

        <div className="airport-drawer-current-airport" aria-live="polite">
          <img className="airport-drawer-current-airport-icon" src={hotelIcon} alt="" aria-hidden="true" />
          <p className="airport-drawer-current-airport-text">
            현재 숙소 <strong>{currentHotelLabel}</strong>
          </p>
        </div>
        {areaNote ? <p className="airport-drawer-note">{areaNote}</p> : null}

        <div className="airport-drawer-search-wrap">
          <PlaceAutocompleteInput
            className="place-autocomplete-shell--hotel"
            placeTypes={HOTEL_PLACE_TYPES}
            locationBiasQuery={locationBiasQuery}
            placeholder="숙소 이름 또는 호텔명을 검색하세요"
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
            <section className="airport-drawer-section" aria-label="선택한 숙소">
              <h4>선택한 숙소</h4>
              <ul className="airport-option-list">
                {draftHotels.map((hotel) => {
                  const placeId = hotel.placeId.trim();
                  const isSelected = selectedDraftHotelPlaceId === placeId;
                  const canFocusHotelOnMap = canFocusOnMap(hotel, onFocusHotelOnMap);
                  return (
                    <li key={placeId || hotel.name}>
                      <div
                        role="button"
                        tabIndex={0}
                        className={`airport-option-card ${isSelected ? "is-selected" : ""}`}
                        onClick={() => selectDraftHotel(hotel)}
                        onKeyDown={(event) => handleHotelCardKeyDown(event, hotel)}
                      >
                        <div className="airport-option-card-head">
                          <div className="airport-code-chip">HOTEL</div>
                          <span className={`airport-radio ${isSelected ? "is-selected" : ""}`} aria-hidden="true" />
                        </div>
                        <h5>{hotel.name}</h5>
                        {canFocusHotelOnMap ? (
                          <div className="airport-location-row">
                            <p className="airport-distance">지도에서 위치 보기</p>
                            <button
                              type="button"
                              className="airport-map-focus-button"
                              onClick={(event) => {
                                event.stopPropagation();
                                selectDraftHotel(hotel);
                              }}
                              // 카드의 Enter·Space 고르기와 겹치지 않게 막는다(Tab·Esc는 창이 받는다)
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.stopPropagation();
                                }
                              }}
                              aria-label={`${hotel.name} view on map`}
                            >
                              <img src={markerMapIcon} alt="" aria-hidden="true" loading="lazy" decoding="async" />
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : (
            <section className="airport-drawer-empty">
              <p>검색 결과에서 숙소를 선택하면 아래 확인 버튼으로 반영됩니다.</p>
            </section>
          )}
        </div>

        {draftHotel ? (
          <footer className="airport-drawer-footer">
            <div className="airport-drawer-selection-card">
              <img className="airport-drawer-selection-icon" src={hotelIcon} alt="" aria-hidden="true" />
              <div className="airport-drawer-selection-body">
                <p className="airport-drawer-selection-label">선택한 숙소</p>
                <p className="airport-drawer-selection-value">{draftHotel.name}</p>
              </div>
            </div>
            <button
              type="button"
              className="airport-drawer-confirm"
              onClick={() => {
                onConfirm(draftHotel);
              }}
            >
              숙소 반영하기
            </button>
          </footer>
        ) : null}
      </aside>
    </div>
  );
}
