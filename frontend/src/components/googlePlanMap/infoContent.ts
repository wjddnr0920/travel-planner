const PLACE_UI_KIT_FONT =
  '"Avenir Next", "SUIT Variable", "Pretendard", "Noto Sans KR", "Apple SD Gothic Neo", sans-serif';
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

export interface PlaceGuideAction {
  label: string;
  // 담을 곳이 하나로 정해져 있으면 메뉴를 펼치지 않고 이 이름의 버튼으로 바로 담는다
  direct?: boolean;
  onSelect: () => void | Promise<void>;
}

type PoiInfoContentVariant = "default" | "hotel";

// 숙소나 공항으로 정하는 버튼. 할 일이 하나면 바로 하고, 여럿이면 메뉴를 펼친다. 없으면 이미 정한 곳이라 누를 수 없다
export interface AnchorButton {
  kind: "hotel" | "airport";
  label: string;
  actions: PlaceGuideAction[];
}

const ADD_LABEL = "일정에 담기";
// 버튼 그림을 이루는 선. 숙소와 공항은 여행 정보 줄과 같은 그림이고(lucide의 BedDouble, Plane), 검색 결과 목록의 버튼도 쓴다
const BOOKMARK_ICON = ["M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"];
export const ANCHOR_ICONS: Record<AnchorButton["kind"], string[]> = {
  hotel: [
    "M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8",
    "M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4",
    "M12 4v6",
    "M2 18h20"
  ],
  airport: [
    "M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"
  ]
};

// 지도 위 장소 카드는 작게 띄운다(폭 360px, 제목 15px, 글자 13px, 안쪽 여백 줄임).
// 구글 카드는 폭이 350px보다 좁으면 사진을 빼서 360px로 둔다. 바깥 틀 폭은 map.css의 .map-poi-info와 같다
function applyCompactPlaceCardStyle(compactCard: HTMLElement): void {
  compactCard.style.width = "360px";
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
  compactCard.style.setProperty("--gmp-mat-font-title-small", `600 15px / 20px ${PLACE_UI_KIT_FONT}`);
  compactCard.style.setProperty("--gmp-mat-font-body-medium", `400 13px / 18px ${PLACE_UI_KIT_FONT}`);
  compactCard.style.setProperty("--gmp-mat-font-body-small", `500 12px / 16px ${PLACE_UI_KIT_FONT}`);
  compactCard.style.setProperty("--gmp-mat-spacing-extra-small", "2px");
  compactCard.style.setProperty("--gmp-mat-spacing-small", "4px");
  compactCard.style.setProperty("--gmp-mat-spacing-medium", "8px");
  compactCard.style.setProperty("--gmp-mat-spacing-large", "12px");
}

function createButtonIcon(paths: string[]): SVGSVGElement {
  const icon = document.createElementNS(SVG_NAMESPACE, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.classList.add("map-poi-guide-button-icon");

  for (const pathData of paths) {
    const path = document.createElementNS(SVG_NAMESPACE, "path");
    path.setAttribute("d", pathData);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("stroke-width", "2.3");
    icon.appendChild(path);
  }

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

function createGuideButtonLabel(text: string, icon: string[]): HTMLSpanElement {
  const label = document.createElement("span");
  label.className = "map-poi-guide-button-label";
  label.appendChild(createButtonIcon(icon));

  const labelText = document.createElement("span");
  labelText.textContent = text;
  label.appendChild(labelText);

  return label;
}

function runGuideAction(action: PlaceGuideAction): void {
  void Promise.resolve(action.onSelect()).catch((err: unknown) => {
    console.error("Failed to run map guide action", err);
  });
}

// 메뉴 없이 누르면 바로 하는 버튼(예: 3일차에 담기, 숙소로 정하기). 할 일이 없으면 누를 수 없다
function createDirectButton(action: PlaceGuideAction | undefined, label: string, icon: string[]): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-poi-guide-button";
  button.disabled = action === undefined;
  button.appendChild(createGuideButtonLabel(label, icon));
  button.addEventListener("click", () => runGuideAction(action!));
  return button;
}

// 누르면 메뉴를 펼치는 버튼(예: 일정에 담기, 공항으로 정하기)
function createGuideButton(actions: PlaceGuideAction[], label: string, icon: string[]): HTMLSpanElement {
  const root = document.createElement("span");

  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-poi-guide-button";
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-expanded", "false");
  button.disabled = actions.length === 0;

  const menu = document.createElement("span");
  menu.className = "map-poi-guide-button-menu";
  menu.appendChild(createButtonIcon(["m6 9 6 6 6-6"]));

  button.appendChild(createGuideButtonLabel(label, icon));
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
  (root as HTMLSpanElement & { cleanupFloatingGuideMenu?: () => void }).cleanupFloatingGuideMenu = removeMenu;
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
      runGuideAction(action);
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

// 카드 아래의 버튼 줄. 담는 버튼이 없어 아직 줄이 없는 카드에는 새로 만든다
function buttonRow(card: HTMLElement): HTMLElement {
  let row = card.querySelector<HTMLElement>(".map-poi-guide-action");
  if (!row) {
    row = document.createElement("div");
    row.className = "map-poi-guide-action";
    card.appendChild(row);
  }
  return row;
}

// 이미 띄운 장소 카드의 담는 버튼 앞에 숙소나 공항으로 정하는 버튼을 붙인다
export function addAnchorButton(card: HTMLElement, { kind, label, actions }: AnchorButton): void {
  const icon = ANCHOR_ICONS[kind];
  buttonRow(card).prepend(
    actions.length > 1 ? createGuideButton(actions, label, icon) : createDirectButton(actions[0], label, icon)
  );
}

// 이미 띄운 장소 카드의 아래 줄 왼쪽에 버튼을 붙인다(지도 검색으로 찾은 우리 식당의 후기 버튼)
export function addCardButton(card: HTMLElement, label: string, className: string, onClick: () => void): void {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.append(label, createButtonIcon(["m9 18 6-6-6-6"]));
  button.addEventListener("click", onClick);
  buttonRow(card).prepend(button);
}

// 카드가 다 불러온 뒤 알려 주는 그 장소의 자리. 불러오지 못하면 null
export function loadedLocation(card: HTMLElement): Promise<google.maps.LatLng | null> {
  const details = card.querySelector("gmp-place-details-compact") as HTMLElement & { place?: google.maps.places.Place };
  return new Promise((resolve) => {
    details.addEventListener("gmp-load", () => resolve(details.place?.location ?? null), { once: true });
    details.addEventListener("gmp-error", () => resolve(null), { once: true });
  });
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
    const [first] = guideActions;
    buttonRow(root).append(
      first.direct
        ? createDirectButton(first, first.label, BOOKMARK_ICON)
        : createGuideButton(guideActions, ADD_LABEL, BOOKMARK_ICON)
    );
  }

  return root;
}
