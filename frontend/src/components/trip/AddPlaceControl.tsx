import PlaceAutocompleteInput from "../PlaceAutocompleteInput";
import type { AutocompletePlace } from "../../lib/selectedPlace";

interface AddPlaceControlProps {
  open: boolean;
  // 검색 결과를 여행 지역 근처로 좁힌다
  locationBiasQuery: string;
  disabled: boolean;
  onOpen: () => void;
  onClose: () => void;
  onSelectPlace: (place: AutocompletePlace) => void;
}

// 일차에 관광지를 더하는 검색. 검색창은 열 때마다 위치 기준을 잡느라 지오코딩을 한 번 하므로 누를 때만 연다
export default function AddPlaceControl({
  open,
  locationBiasQuery,
  disabled,
  onOpen,
  onClose,
  onSelectPlace
}: AddPlaceControlProps) {
  if (!open) {
    return (
      <button type="button" className="trip-add-place-button" disabled={disabled} onClick={onOpen}>
        + 관광지 추가
      </button>
    );
  }

  return (
    <div className="trip-add-place">
      <PlaceAutocompleteInput
        className="place-autocomplete-shell--trip"
        locationBiasQuery={locationBiasQuery}
        placeholder="추가할 관광지를 검색해서 고르세요"
        onSelectPlace={onSelectPlace}
      />
      <button type="button" className="trip-secondary-button" onClick={onClose}>
        닫기
      </button>
    </div>
  );
}
