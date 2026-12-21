// 지도에서 고른 곳의 장소 카드. 검색으로 찾은 곳, 지도에서 바로 누른 곳, 일정에 담은 관광지 핀이 함께 쓴다.
// 공항이면 공항으로 정하는 버튼을, 호텔이면 숙소로 정하는 버튼과 담는 버튼을, 그 밖에는 담는 버튼을 둔다.
// 검색 결과 목록의 버튼도 여기서 정한 글과 고르는 것을 쓴다

import type { SelectedPlace } from "../../types";
import type { AirportSelectionTarget } from "../AirportPickerDrawer";
import { addAnchorButton, buildPoiInfoContent, type AnchorButton } from "./infoContent";
import type { MapAnchorPicks, MapItineraryDayOption } from "./types";

// 공항 버튼을 누르면 고르는 것
const AIRPORT_CHOICES: Array<{ label: string; targets: AirportSelectionTarget[] }> = [
  { label: "입국·출국 모두", targets: ["arrival", "departure"] },
  { label: "입국 공항", targets: ["arrival"] },
  { label: "출국 공항", targets: ["departure"] }
];

// 호텔을 숙소로 정하는 버튼. 이미 숙소로 정한 곳이면 그렇다고 알리고 할 일이 없다
export function hotelButton(placeId: string, { hotelId }: MapAnchorPicks, onPick: () => void | Promise<void>): AnchorButton {
  if (hotelId === placeId) {
    return { kind: "hotel", label: "지금 숙소", actions: [] };
  }
  const label = hotelId === null ? "숙소로 정하기" : "숙소로 바꾸기";
  return { kind: "hotel", label, actions: [{ label, onSelect: onPick }] };
}

// 공항을 입국·출국 공항으로 정하는 버튼. 입국·출국 모두 이미 그 공항이면 할 일이 없다
export function airportButton(
  placeId: string,
  { arrivalId, departureId }: MapAnchorPicks,
  onPick: (targets: AirportSelectionTarget[]) => void
): AnchorButton {
  if (arrivalId === placeId && departureId === placeId) {
    return { kind: "airport", label: "지금 공항", actions: [] };
  }
  return {
    kind: "airport",
    label: arrivalId === null && departureId === null ? "공항으로 정하기" : "공항으로 바꾸기",
    actions: AIRPORT_CHOICES.map(({ label, targets }) => ({ label, onSelect: () => onPick(targets) }))
  };
}

interface PickCardOptions {
  placeId: string;
  // 담을 수 있는 날. 일정을 고칠 수 없으면 비어 있다
  dayOptions: MapItineraryDayOption[];
  // 일정을 고칠 수 있을 때만 있다
  picks: MapAnchorPicks | undefined;
  // 숙박하는 곳인지. 카드를 띄운 뒤에 알게 되어 숙소 버튼은 그때 붙인다
  isLodging: (card: HTMLElement) => Promise<boolean>;
  // asVisit: 숙소로 정하는 버튼이 따로 있는 호텔이라, 숙소가 비어 있어도 그날 들를 곳으로 담는다
  onAdd: (day: number, asVisit: boolean) => void | Promise<void>;
  onPickHotel: () => void | Promise<void>;
  onPickAirport: (airport: SelectedPlace, targets: AirportSelectionTarget[]) => void;
}

export function buildPickCard({
  placeId,
  dayOptions,
  picks,
  isLodging,
  onAdd,
  onPickHotel,
  onPickAirport
}: PickCardOptions): HTMLDivElement {
  const airport = picks?.airports.get(placeId);
  if (picks && (airport || picks.hotelId === placeId)) {
    const card = buildPoiInfoContent({ placeId });
    addAnchorButton(
      card,
      airport
        ? airportButton(placeId, picks, (targets) => onPickAirport(airport, targets))
        : hotelButton(placeId, picks, onPickHotel)
    );
    return card;
  }

  let isHotel = false;
  const card = buildPoiInfoContent({
    placeId,
    guideActions: dayOptions.map(({ dayIndex, label, direct }) => ({
      label,
      direct,
      onSelect: () => onAdd(dayIndex, isHotel)
    }))
  });
  if (picks) {
    void isLodging(card).then((found) => {
      if (found) {
        isHotel = true;
        addAnchorButton(card, hotelButton(placeId, picks, onPickHotel));
      }
    });
  }
  return card;
}
