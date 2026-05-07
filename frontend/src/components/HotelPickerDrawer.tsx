import { useEffect, useState } from "react";

import hotelIcon from "../assets/hotel.svg";
import rightArrowIcon from "../assets/right-arrow.svg";
import PlaceAutocompleteInput from "./PlaceAutocompleteInput";

export interface HotelOption {
  placeId: string;
  name: string;
  lat?: number;
  lng?: number;
}

interface HotelPickerDrawerProps {
  open: boolean;
  selectedHotel?: HotelOption | null;
  currentHotelName?: string;
  onClose: () => void;
  onConfirm: (hotel: HotelOption) => void;
}

const CLOSE_ANIMATION_MS = 220;
const HOTEL_PLACE_TYPES = ["lodging"];

export default function HotelPickerDrawer({
  open,
  selectedHotel = null,
  currentHotelName,
  onClose,
  onConfirm
}: HotelPickerDrawerProps) {
  const [isMounted, setIsMounted] = useState(open);
  const [isClosing, setIsClosing] = useState(false);
  const [draftHotel, setDraftHotel] = useState<HotelOption | null>(selectedHotel);
  const [hasPickedHotel, setHasPickedHotel] = useState(false);

  useEffect(() => {
    if (open) {
      setIsMounted(true);
      setIsClosing(false);
      setDraftHotel(selectedHotel ?? null);
      setHasPickedHotel(false);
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

  const currentHotelLabel = (currentHotelName ?? "").trim() || "아직 선택된 숙소 없음";

  return (
    <div
      className={`airport-drawer-root ${isClosing ? "is-closing" : "is-open"}`}
      role="dialog"
      aria-modal="true"
      aria-label="숙소 선택"
    >
      <button type="button" className="airport-drawer-backdrop" onClick={onClose} aria-label="숙소 선택 닫기" />
      <aside className="airport-drawer-panel">
        <header className="airport-drawer-header">
          <div>
            <h3>숙소 선택</h3>
          </div>
          <button type="button" className="airport-drawer-close" onClick={onClose} aria-label="닫기">
            <img className="airport-drawer-close-icon" src={rightArrowIcon} alt="" aria-hidden="true" />
          </button>
        </header>

        <div className="airport-drawer-current-airport" aria-live="polite">
          <img className="airport-drawer-current-airport-icon" src={hotelIcon} alt="" aria-hidden="true" />
          <p className="airport-drawer-current-airport-text">
            현재 숙소 <strong>{currentHotelLabel}</strong>
          </p>
        </div>

        <div className="airport-drawer-search-wrap">
          <PlaceAutocompleteInput
            className="place-autocomplete-shell--hotel"
            variant="placeWidget"
            placeTypes={HOTEL_PLACE_TYPES}
            placeholder="숙소 이름 또는 호텔명을 검색하세요"
            onSelectPlace={({ placeName, placeId, lat, lng }) => {
              setDraftHotel({
                placeId: placeId.trim(),
                name: placeName.trim(),
                lat,
                lng
              });
              setHasPickedHotel(true);
            }}
          />
        </div>

        <div className="airport-drawer-content">
          <section className="airport-drawer-empty">
            <p>검색 결과에서 숙소를 선택하면 아래 확인 버튼으로 반영됩니다.</p>
          </section>
        </div>

        {draftHotel && hasPickedHotel ? (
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
