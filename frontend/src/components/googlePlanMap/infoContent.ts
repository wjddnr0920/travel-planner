import type { CommunityPlaceMarker } from "../../types";
import type { AirportDirectoryMapPoint } from "./types";

const PLACE_UI_KIT_FONT =
  '"Avenir Next", "SUIT Variable", "Pretendard", "Noto Sans KR", "Apple SD Gothic Neo", sans-serif';
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

export interface PlaceGuideAction {
  label: string;
  onSelect: () => void | Promise<void>;
}

type PoiInfoContentVariant = "default" | "hotel";

function applyCompactPlaceCardStyle(compactCard: HTMLElement): void {
  compactCard.style.width = "500px";
  compactCard.style.maxWidth = "calc(100vw - 64px)";
  compactCard.style.margin = "0";
  compactCard.style.padding = "0";
  compactCard.style.border = "none";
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

function createButtonIcon(pathData: string): SVGSVGElement {
  const icon = document.createElementNS(SVG_NAMESPACE, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.classList.add("map-poi-guide-button-icon");

  const path = document.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute("d", pathData);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("stroke-width", "2.3");
  icon.appendChild(path);

  return icon;
}

function positionFloatingGuideMenu(button: HTMLButtonElement, menu: HTMLDivElement): void {
  const rect = button.getBoundingClientRect();
  const gap = 6;
  const menuWidth = menu.offsetWidth || 128;
  const menuHeight = menu.offsetHeight || 0;
  const left = Math.max(8, Math.min(window.innerWidth - menuWidth - 8, rect.right - menuWidth));
  const preferredTop = rect.bottom + gap;
  const top =
    preferredTop + menuHeight <= window.innerHeight - 8
      ? preferredTop
      : Math.max(8, rect.top - menuHeight - gap);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

function setGuideMenuOpen(button: HTMLButtonElement, menu: HTMLDivElement, isOpen: boolean): void {
  if (isOpen && !menu.isConnected) {
    document.body.appendChild(menu);
  }
  button.classList.toggle("is-open", isOpen);
  button.setAttribute("aria-expanded", String(isOpen));
  menu.hidden = !isOpen;
  if (isOpen) {
    positionFloatingGuideMenu(button, menu);
  } else {
    menu.remove();
  }
}

function createGuideButton(actions: PlaceGuideAction[]): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "map-poi-guide-action";

  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-poi-guide-button";
  button.setAttribute("aria-label", "일정에 담기");
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.disabled = actions.length === 0;

  const label = document.createElement("span");
  label.className = "map-poi-guide-button-label";
  label.appendChild(createButtonIcon("M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"));

  const labelText = document.createElement("span");
  labelText.textContent = "일정에 담기";
  label.appendChild(labelText);

  const menu = document.createElement("span");
  menu.className = "map-poi-guide-button-menu";
  menu.appendChild(createButtonIcon("m6 9 6 6 6-6"));

  button.appendChild(label);
  button.appendChild(menu);

  const actionMenu = document.createElement("div");
  actionMenu.className = "map-poi-guide-menu";
  actionMenu.setAttribute("role", "menu");
  actionMenu.hidden = true;

  const closeMenu = () => {
    setGuideMenuOpen(button, actionMenu, false);
  };
  const updateMenuPosition = () => {
    if (!actionMenu.hidden) {
      positionFloatingGuideMenu(button, actionMenu);
    }
  };
  const removeMenu = () => {
    window.removeEventListener("resize", updateMenuPosition);
    window.removeEventListener("scroll", updateMenuPosition, true);
    document.removeEventListener("click", closeMenu);
    actionMenu.remove();
  };
  root.dataset.hasFloatingGuideMenu = "true";
  (root as HTMLDivElement & { cleanupFloatingGuideMenu?: () => void }).cleanupFloatingGuideMenu = removeMenu;
  window.addEventListener("resize", updateMenuPosition);
  window.addEventListener("scroll", updateMenuPosition, true);
  document.addEventListener("click", closeMenu);

  actions.forEach((action) => {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "map-poi-guide-menu-item";
    item.setAttribute("role", "menuitem");
    item.textContent = action.label;
    item.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      setGuideMenuOpen(button, actionMenu, false);
      void Promise.resolve(action.onSelect()).catch((err: unknown) => {
        console.error("Failed to run map guide action", err);
      });
    });
    actionMenu.appendChild(item);
  });

  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (button.disabled) {
      return;
    }
    setGuideMenuOpen(button, actionMenu, actionMenu.hidden);
  });

  root.addEventListener("click", (event) => {
    event.stopPropagation();
  });
  root.appendChild(button);

  return root;
}

function cleanupFloatingGuideMenus(root: HTMLElement): void {
  for (const item of root.querySelectorAll("[data-has-floating-guide-menu='true']")) {
    (item as HTMLElement & { cleanupFloatingGuideMenu?: () => void }).cleanupFloatingGuideMenu?.();
  }
}

export function buildPoiInfoContent({
  placeId,
  guideActions = [],
  variant = "default"
}: {
  placeId: string;
  guideActions?: PlaceGuideAction[];
  variant?: PoiInfoContentVariant;
}): HTMLDivElement {
  const root = document.createElement("div");
  root.className = variant === "hotel" ? "map-poi-info map-poi-info--hotel" : "map-poi-info";
  const originalRemove = root.remove.bind(root);
  root.remove = () => {
    cleanupFloatingGuideMenus(root);
    originalRemove();
  };

  const compactCard = document.createElement("gmp-place-details-compact");
  compactCard.className = "map-poi-ui-kit";
  compactCard.setAttribute("orientation", "horizontal");
  applyCompactPlaceCardStyle(compactCard);

  const placeRequest = document.createElement("gmp-place-details-place-request");
  placeRequest.setAttribute("place", placeId);
  compactCard.appendChild(placeRequest);
  compactCard.appendChild(document.createElement("gmp-place-standard-content"));
  root.appendChild(compactCard);
  if (guideActions.length > 0) {
    root.appendChild(createGuideButton(guideActions));
  }

  return root;
}

export function buildCommunityPlaceInfoContent({
  place,
  guideActions = []
}: {
  place: CommunityPlaceMarker;
  guideActions?: PlaceGuideAction[];
}): HTMLDivElement {
  const root = document.createElement("div");
  root.className = "map-community-info";
  const originalRemove = root.remove.bind(root);
  root.remove = () => {
    cleanupFloatingGuideMenus(root);
    originalRemove();
  };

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
  if (guideActions.length > 0) {
    root.appendChild(createGuideButton(guideActions));
  }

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
