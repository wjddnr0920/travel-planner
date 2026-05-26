import type { CommunityPlaceMarker } from "../../types";
import type { AirportDirectoryMapPoint } from "./types";

function appendAddButton({
  root,
  selectedDayIndex,
  ariaLabel,
  onClickAdd,
  buttonLabel,
  requiresSelectedDay = true
}: {
  root: HTMLDivElement;
  selectedDayIndex: number | null;
  ariaLabel: string;
  onClickAdd: (() => void) | null;
  buttonLabel?: string;
  requiresSelectedDay?: boolean;
}): void {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-poi-add-button";
  button.textContent =
    buttonLabel ?? (selectedDayIndex !== null ? `장소 추가하기(${selectedDayIndex}일차)` : "추가할 일차 선택");
  button.setAttribute("aria-label", ariaLabel);
  const disabled = (requiresSelectedDay && selectedDayIndex === null) || !onClickAdd;
  button.disabled = disabled;
  if (!disabled && onClickAdd) {
    button.addEventListener("click", onClickAdd);
  }
  root.appendChild(button);
}

export function buildPoiInfoContent({
  placeId,
  placeName,
  selectedDayIndex,
  onClickAdd,
  actionButtonLabel,
  actionAriaLabel,
  requiresSelectedDayForAction = true
}: {
  placeId: string;
  placeName: string;
  selectedDayIndex: number | null;
  onClickAdd: (() => void) | null;
  actionButtonLabel?: string;
  actionAriaLabel?: string;
  requiresSelectedDayForAction?: boolean;
}): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "map-poi-info";

  const appendCompactDetails = () => {
    const compactCard = document.createElement("gmp-place-details-compact");
    compactCard.className = "map-poi-ui-kit";
    compactCard.setAttribute("orientation", "vertical");
    compactCard.setAttribute("truncation-preferred", "");

    const placeRequest = document.createElement("gmp-place-details-place-request");
    placeRequest.setAttribute("place", placeId);
    compactCard.appendChild(placeRequest);
    compactCard.appendChild(document.createElement("gmp-place-all-content"));
    root.appendChild(compactCard);
  };

  const fullDetailsClass = customElements.get("gmp-place-details");
  if (fullDetailsClass) {
    const detailCard = document.createElement("gmp-place-details");
    detailCard.className = "map-poi-ui-kit";
    detailCard.setAttribute("size", "large");

    const detailCardWithConfigure = detailCard as unknown as {
      configureFromPlace?: (place: google.maps.places.Place) => Promise<void>;
    };
    if (typeof detailCardWithConfigure.configureFromPlace === "function") {
      root.appendChild(detailCard);
      const place = new google.maps.places.Place({
        id: placeId,
        requestedLanguage: "ko",
        requestedRegion: "kr"
      });
      void detailCardWithConfigure.configureFromPlace(place).catch(() => {
        if (detailCard.parentNode === root) {
          root.removeChild(detailCard);
        }
        appendCompactDetails();
      });
    } else {
      appendCompactDetails();
    }
  } else {
    appendCompactDetails();
  }

  appendAddButton({
    root,
    selectedDayIndex,
    ariaLabel: actionAriaLabel ?? `Add ${placeName} to itinerary`,
    onClickAdd,
    buttonLabel: actionButtonLabel,
    requiresSelectedDay: requiresSelectedDayForAction
  });

  return root;
}

export function buildCommunityPlaceInfoContent({
  place,
  selectedDayIndex,
  onClickAdd
}: {
  place: CommunityPlaceMarker;
  selectedDayIndex: number | null;
  onClickAdd: (() => void) | null;
}): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "map-community-info";

  const title = document.createElement("h4");
  title.textContent = place.display_name;
  root.appendChild(title);

  const meta = document.createElement("p");
  const typeText = place.type?.trim() ? place.type.trim() : "Unknown";
  meta.className = "map-community-meta";
  meta.textContent = typeText;
  root.appendChild(meta);

  const address = document.createElement("p");
  address.className = "map-community-address";
  address.textContent = place.address;
  root.appendChild(address);

  const mapLink = document.createElement("a");
  mapLink.className = "map-community-link";
  mapLink.href = place.google_map_url;
  mapLink.target = "_blank";
  mapLink.rel = "noreferrer noopener";
  mapLink.textContent = "Open in Google Maps";
  root.appendChild(mapLink);

  appendAddButton({
    root,
    selectedDayIndex,
    ariaLabel: `Add ${place.display_name} to itinerary`,
    onClickAdd
  });

  return root;
}

export function buildAirportInfoContent(airport: AirportDirectoryMapPoint): HTMLDivElement {
  const content = document.createElement("div");
  content.className = "map-airport-info";
  const code = document.createElement("p");
  code.textContent = airport.code;
  content.appendChild(code);
  return content;
}

export function buildAirportInfoHeader(airport: AirportDirectoryMapPoint): HTMLDivElement {
  const header = document.createElement("div");
  header.className = "map-airport-info-header";
  header.textContent = airport.name;
  return header;
}
