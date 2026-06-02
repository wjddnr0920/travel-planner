import type { CommunityPlaceMarker } from "../../types";
import type { AirportDirectoryMapPoint } from "./types";

const PLACE_UI_KIT_FONT =
  '"Avenir Next", "SUIT Variable", "Pretendard", "Noto Sans KR", "Apple SD Gothic Neo", sans-serif';

function applyCompactPlaceCardStyle(compactCard: HTMLElement): void {
  compactCard.style.width = "500px";
  compactCard.style.maxWidth = "calc(100vw - 64px)";
  compactCard.style.margin = "0";
  compactCard.style.padding = "0";
  compactCard.style.border = "1px solid #dbe4f3";
  compactCard.style.borderRadius = "20px";
  compactCard.style.overflow = "hidden";
  compactCard.style.backgroundColor = "#ffffff";
  compactCard.style.boxSizing = "border-box";
  compactCard.style.colorScheme = "light";
  compactCard.style.setProperty("--gmp-mat-color-surface", "#ffffff");
  compactCard.style.setProperty("--gmp-mat-color-on-surface", "#1b263c");
  compactCard.style.setProperty("--gmp-mat-color-on-surface-variant", "#4e5d77");
  compactCard.style.setProperty("--gmp-mat-color-primary", "#254f8f");
  compactCard.style.setProperty("--gmp-mat-color-info", "#35507a");
  compactCard.style.setProperty("--gmp-mat-color-outline-decorative", "#dbe4f3");
  compactCard.style.setProperty("--gmp-mat-font-family", PLACE_UI_KIT_FONT);
  compactCard.style.setProperty("--gmp-mat-font-title-small", `600 20px / 26px ${PLACE_UI_KIT_FONT}`);
  compactCard.style.setProperty("--gmp-mat-font-body-medium", `400 15px / 21px ${PLACE_UI_KIT_FONT}`);
  compactCard.style.setProperty("--gmp-mat-font-body-small", `500 14px / 19px ${PLACE_UI_KIT_FONT}`);
}

export function buildPoiInfoContent({ placeId }: { placeId: string }): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "map-poi-info";

  const compactCard = document.createElement("gmp-place-details-compact");
  compactCard.className = "map-poi-ui-kit";
  compactCard.setAttribute("orientation", "horizontal");
  applyCompactPlaceCardStyle(compactCard);

  const placeRequest = document.createElement("gmp-place-details-place-request");
  placeRequest.setAttribute("place", placeId);
  compactCard.appendChild(placeRequest);
  compactCard.appendChild(document.createElement("gmp-place-standard-content"));
  root.appendChild(compactCard);

  return root;
}

export function buildCommunityPlaceInfoContent({ place }: { place: CommunityPlaceMarker }): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "map-community-info";

  const title = document.createElement("h4");
  title.textContent = place.display_name;
  root.appendChild(title);

  const meta = document.createElement("p");
  meta.className = "map-community-meta";
  meta.textContent = place.label?.trim() ?? "";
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
