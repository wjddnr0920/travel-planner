import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from "react";

import aeroKLogo from "../assets/airlines/aero_k.svg";
import airBusanLogo from "../assets/airlines/air_busan.svg";
import airPremiaLogo from "../assets/airlines/air_premia.svg";
import airSeoulLogo from "../assets/airlines/air_seoul.svg";
import asianaAirlineLogo from "../assets/airlines/asiana_airline.svg";
import easterJetLogo from "../assets/airlines/easter_jet.svg";
import jejuAirLogo from "../assets/airlines/jeju_air.svg";
import jinAirLogo from "../assets/airlines/jin_air.svg";
import koreanAirLogo from "../assets/airlines/korean_air.svg";
import parataAirLogo from "../assets/airlines/parata_air.svg";
import tWayLogo from "../assets/airlines/t_way.svg";
import airportIcon from "../assets/airport_panel.svg";
import markerMapIcon from "../assets/marker/marker-map.svg";
import rightArrowIcon from "../assets/right-arrow.svg";
import { matchesAirportKeyword } from "../lib/plannerHelpers";
import { useDrawerKeyboard } from "../lib/useDrawerKeyboard";
import ReloadButton from "./ReloadButton";
import { ANCHOR_META } from "./trip/TripStops";

export type AirportSelectionTarget = "arrival" | "departure";

export interface AirportOption {
  code: string;
  nameKo: string;
  nameEn?: string;
  locationHint?: string;
  googlePlaceId?: string;
  lat?: number;
  lng?: number;
  address?: string;
  airlines: string[];
  recommended?: boolean;
}

interface AirportPickerDrawerProps {
  open: boolean;
  // 입국·출국 중 어느 공항을 고르는지
  target: AirportSelectionTarget;
  airports: AirportOption[];
  loading?: boolean;
  errorMessage?: string | null;
  // 공항 목록을 불러오지 못했을 때 다시 불러온다
  onReload: () => void;
  selectedAirportCode?: string;
  mapSelectedAirport?: { requestId: number; code: string } | null;
  currentAirportName?: string;
  onClose: () => void;
  onConfirm: (airport: AirportOption, options: { syncBothAirports: boolean }) => void;
  onFocusAirportOnMap?: (airport: AirportOption) => void;
}

const CLOSE_ANIMATION_MS = 220;
const MAX_VISIBLE_AIRLINES = 3;

const AIRLINE_LOGO_BY_KEY = new Map<string, string>([
  ["대한항공", koreanAirLogo],
  ["koreanair", koreanAirLogo],
  ["아시아나항공", asianaAirlineLogo],
  ["asianaairline", asianaAirlineLogo],
  ["asianaairlines", asianaAirlineLogo],
  ["에어로케이", aeroKLogo],
  ["aerok", aeroKLogo],
  ["에어부산", airBusanLogo],
  ["airbusan", airBusanLogo],
  ["에어서울", airSeoulLogo],
  ["airseoul", airSeoulLogo],
  ["에어프레미아", airPremiaLogo],
  ["airpremia", airPremiaLogo],
  ["이스타항공", easterJetLogo],
  ["easterjet", easterJetLogo],
  ["eastarjet", easterJetLogo],
  ["제주항공", jejuAirLogo],
  ["jejuair", jejuAirLogo],
  ["진에어", jinAirLogo],
  ["jinair", jinAirLogo],
  ["티웨이항공", tWayLogo],
  ["twayair", tWayLogo],
  ["tway", tWayLogo],
  ["파라타항공", parataAirLogo],
  ["parataair", parataAirLogo]
]);

const AIRLINE_LOGO_CLASS_BY_SRC = new Map<string, string>([
  [koreanAirLogo, "airport-airline-logo--korean-air"],
  [asianaAirlineLogo, "airport-airline-logo--asiana-airlines"],
  [aeroKLogo, "airport-airline-logo--aero-k"],
  [airBusanLogo, "airport-airline-logo--air-busan"],
  [airSeoulLogo, "airport-airline-logo--air-seoul"],
  [airPremiaLogo, "airport-airline-logo--air-premia"],
  [easterJetLogo, "airport-airline-logo--eastar-jet"],
  [jejuAirLogo, "airport-airline-logo--jeju-air"],
  [jinAirLogo, "airport-airline-logo--jin-air"],
  [tWayLogo, "airport-airline-logo--t-way"],
  [parataAirLogo, "airport-airline-logo--parata-air"]
]);

function normalizeAirlineKey(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9가-힣]/g, "");
}

function resolveAirlineLogo(airline: string): string | null {
  return AIRLINE_LOGO_BY_KEY.get(normalizeAirlineKey(airline)) ?? null;
}

function resolveAirlineLogoClassName(logoSrc: string): string {
  return AIRLINE_LOGO_CLASS_BY_SRC.get(logoSrc) ?? "";
}

export default function AirportPickerDrawer({
  open,
  target,
  airports,
  loading = false,
  errorMessage = null,
  onReload,
  selectedAirportCode,
  mapSelectedAirport = null,
  currentAirportName,
  onClose,
  onConfirm,
  onFocusAirportOnMap
}: AirportPickerDrawerProps) {
  const [isMounted, setIsMounted] = useState(open);
  const [isClosing, setIsClosing] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [draftCode, setDraftCode] = useState<string | null>(selectedAirportCode ?? null);
  const [hasPickedAirport, setHasPickedAirport] = useState(false);
  const [openAirlinePopoverCode, setOpenAirlinePopoverCode] = useState<string | null>(null);
  const [cachedCurrentAirportName, setCachedCurrentAirportName] = useState((currentAirportName ?? "").trim());
  const [syncBothAirports, setSyncBothAirports] = useState(true);
  const drawerContentRef = useRef<HTMLDivElement | null>(null);
  const selectedAirportCardRef = useRef<HTMLDivElement | null>(null);
  // Esc는 숨은 항공사 목록이 열려 있으면 그것만 닫고, 다음 Esc에 창을 닫는다
  const keyboard = useDrawerKeyboard({
    open: open && isMounted,
    onClose,
    onEscape: () => {
      if (openAirlinePopoverCode === null) {
        return false;
      }
      setOpenAirlinePopoverCode(null);
      return true;
    }
  });

  useEffect(() => {
    if (open) {
      setIsMounted(true);
      setIsClosing(false);
      setKeyword("");
      setDraftCode(selectedAirportCode ?? null);
      setHasPickedAirport(false);
      setOpenAirlinePopoverCode(null);
      setCachedCurrentAirportName((currentAirportName ?? "").trim());
      setSyncBothAirports(true);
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
  }, [open, selectedAirportCode, isMounted]);

  useEffect(() => {
    if (!open) {
      return;
    }
    setCachedCurrentAirportName((currentAirportName ?? "").trim());
  }, [open, currentAirportName]);

  useEffect(() => {
    if (!open || !mapSelectedAirport) {
      return;
    }
    const nextCode = mapSelectedAirport.code.trim();
    if (!nextCode) {
      return;
    }
    setKeyword("");
    setDraftCode(nextCode);
    setHasPickedAirport(true);
    setOpenAirlinePopoverCode(null);
  }, [open, mapSelectedAirport]);

  useEffect(() => {
    if (!open || !mapSelectedAirport || loading) {
      return;
    }
    const selectedCard = selectedAirportCardRef.current;
    const scrollContainer = drawerContentRef.current;
    if (!selectedCard || !scrollContainer) {
      return;
    }
    const cardOffsetTop = selectedCard.offsetTop;
    const cardHeight = selectedCard.offsetHeight;
    const containerHeight = scrollContainer.clientHeight;
    const targetScrollTop = cardOffsetTop - (containerHeight / 2 - cardHeight / 2);
    const maxScrollTop = Math.max(0, scrollContainer.scrollHeight - containerHeight);
    const nextScrollTop = Math.min(maxScrollTop, Math.max(0, targetScrollTop));
    scrollContainer.scrollTo({ top: nextScrollTop, behavior: "smooth" });
  }, [open, mapSelectedAirport, loading, airports.length, keyword, draftCode]);

  useEffect(() => {
    if (!openAirlinePopoverCode) {
      return;
    }

    const handleOutsideClick = (event: MouseEvent) => {
      const eventTarget = event.target as HTMLElement | null;
      if (!eventTarget) {
        return;
      }
      if (eventTarget.closest(`[data-airline-popover-code="${openAirlinePopoverCode}"]`)) {
        return;
      }
      setOpenAirlinePopoverCode(null);
    };

    window.addEventListener("mousedown", handleOutsideClick);
    return () => window.removeEventListener("mousedown", handleOutsideClick);
  }, [openAirlinePopoverCode]);

  const filteredAirports = useMemo(
    () => airports.filter((airport) => matchesAirportKeyword(airport, keyword)),
    [airports, keyword]
  );
  const recommendedAirports = filteredAirports.filter((airport) => airport.recommended);
  const otherAirports = filteredAirports.filter((airport) => !airport.recommended);
  const selectedAirport = airports.find((airport) => airport.code === draftCode) || null;

  function selectAirport(airport: AirportOption) {
    setDraftCode(airport.code);
    setHasPickedAirport(true);
    setOpenAirlinePopoverCode(null);
    if (typeof airport.lat === "number" && typeof airport.lng === "number") {
      onFocusAirportOnMap?.(airport);
    }
  }

  // [다시 불러오기]는 누르면 사라지니 초점을 닫기 버튼으로 옮긴다(다음 Esc·Tab이 창 안에서 이어지게)
  function reloadAirports() {
    keyboard.closeButtonRef.current!.focus();
    onReload();
  }

  function handleOptionKeyDown(event: ReactKeyboardEvent<HTMLElement>, airport: AirportOption) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectAirport(airport);
    }
  }

  function renderAirlineChip(airportCode: string, airline: string, variant: "default" | "popover" = "default") {
    const logoSrc = resolveAirlineLogo(airline);
    const chipClassName = variant === "popover" ? "airport-airline-chip is-popover" : "airport-airline-chip";
    const key = variant === "popover" ? `${airportCode}-hidden-${airline}` : `${airportCode}-${airline}`;

    if (!logoSrc) {
      return (
        <span className={chipClassName} key={key} title={airline}>
          {airline}
        </span>
      );
    }

    const logoClassName = resolveAirlineLogoClassName(logoSrc);
    const imageClassName = logoClassName ? `airport-airline-logo ${logoClassName}` : "airport-airline-logo";
    return (
      <span className={chipClassName} key={key} title={airline}>
        <img className={imageClassName} src={logoSrc} alt={airline} loading="lazy" decoding="async" />
      </span>
    );
  }

  function renderAirlines(airport: AirportOption) {
    if (airport.airlines.length === 0) {
      return null;
    }

    const visibleAirlines = airport.airlines.slice(0, MAX_VISIBLE_AIRLINES);
    const hiddenAirlines = airport.airlines.slice(MAX_VISIBLE_AIRLINES);
    const isPopoverOpen = openAirlinePopoverCode === airport.code;

    return (
      <div className="airport-airline-chips">
        {visibleAirlines.map((airline) => renderAirlineChip(airport.code, airline))}
        {hiddenAirlines.length > 0 ? (
          <div className="airport-airline-overflow-wrap" data-airline-popover-code={airport.code}>
            <button
              type="button"
              className={`airport-airline-overflow-trigger ${isPopoverOpen ? "is-open" : ""}`}
              onClick={(event) => {
                event.stopPropagation();
                setOpenAirlinePopoverCode((prev) => (prev === airport.code ? null : airport.code));
              }}
              // 카드의 Enter·Space 고르기와 겹치지 않게 막는다(Tab·Esc는 창이 받는다)
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.stopPropagation();
                }
              }}
              aria-haspopup="dialog"
              aria-expanded={isPopoverOpen}
              aria-label={`숨은 항공사 ${hiddenAirlines.length}개 보기`}
            >
              +{hiddenAirlines.length}
            </button>
            {isPopoverOpen ? (
              <div
                className="airport-airline-popover"
                role="dialog"
                aria-label="숨은 항공사"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="airport-airline-popover-list">
                  {hiddenAirlines.map((airline) => renderAirlineChip(airport.code, airline, "popover"))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  function renderLocationHint(airport: AirportOption) {
    const hasLocationHint = Boolean(airport.locationHint);
    const canFocusOnMap =
      typeof airport.lat === "number" && typeof airport.lng === "number" && Boolean(onFocusAirportOnMap);

    if (!hasLocationHint && !canFocusOnMap) {
      return null;
    }

    return (
      <div className="airport-location-row">
        {hasLocationHint ? <p className="airport-distance">{airport.locationHint}</p> : <span className="airport-distance" />}
        {canFocusOnMap ? (
          <button
            type="button"
            className="airport-map-focus-button"
            onClick={(event) => {
              event.stopPropagation();
              onFocusAirportOnMap?.(airport);
            }}
            // 카드의 Enter·Space 고르기와 겹치지 않게 막는다(Tab·Esc는 창이 받는다)
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.stopPropagation();
              }
            }}
            aria-label={`${airport.code} view on map`}
          >
            <img src={markerMapIcon} alt="" aria-hidden="true" loading="lazy" decoding="async" />
          </button>
        ) : null}
      </div>
    );
  }

  if (!isMounted) {
    return null;
  }

  const targetLabel = ANCHOR_META[target].label;
  const headerTitle = `${targetLabel} 선택`;
  const currentAirportLabel = cachedCurrentAirportName || "아직 없음";
  const selectedAirportDisplay = selectedAirport
    ? `${selectedAirport.nameKo}${selectedAirport.code ? ` · ${selectedAirport.code}` : ""}`
    : currentAirportLabel;
  const syncBothAirportsLabel =
    target === "arrival" ? "출국 공항도 같은 공항으로 변경" : "입국 공항도 같은 공항으로 변경";

  return (
    <div
      className={`airport-drawer-root ${isClosing ? "is-closing" : "is-open"}`}
      role="dialog"
      aria-modal="true"
      aria-label={headerTitle}
    >
      <button type="button" className="airport-drawer-backdrop" onClick={onClose} aria-label={`${headerTitle} 닫기`} />
      <aside ref={keyboard.panelRef} className="airport-drawer-panel" onKeyDown={keyboard.onKeyDown}>
        <header className="airport-drawer-header">
          <div>
            <h3>{headerTitle}</h3>
          </div>
          <button ref={keyboard.closeButtonRef} type="button" className="airport-drawer-close" onClick={onClose} aria-label="닫기">
            <img className="airport-drawer-close-icon" src={rightArrowIcon} alt="" aria-hidden="true" />
          </button>
        </header>

        <div className="airport-drawer-current-airport" aria-live="polite">
          <img className="airport-drawer-current-airport-icon" src={airportIcon} alt="" aria-hidden="true" />
          <p className="airport-drawer-current-airport-text">
            현재 공항 <strong>{currentAirportLabel}</strong>
          </p>
        </div>

        <div className="airport-drawer-search-wrap">
          <label className="airport-drawer-search-field" aria-label="공항 검색">
            <span className="airport-drawer-search-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path
                  d="M15.8 15.8L21 21M10.8 18a7.2 7.2 0 1 1 0-14.4 7.2 7.2 0 0 1 0 14.4Z"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <input
              type="text"
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="공항명, 도시명, 지역명 검색"
            />
          </label>
        </div>

        <div className="airport-drawer-content" ref={drawerContentRef}>
          {loading ? (
            <section className="airport-drawer-empty">
              <p>공항 목록을 불러오는 중입니다...</p>
            </section>
          ) : null}

          {!loading && errorMessage ? (
            <section className="airport-drawer-empty" role="alert">
              <p>{errorMessage}</p>
              <ReloadButton onClick={reloadAirports} />
            </section>
          ) : null}

          {!loading && !errorMessage && recommendedAirports.length > 0 ? (
            <section className="airport-drawer-section" aria-label="추천 공항">
              <h4>추천 공항</h4>
              <ul className="airport-option-list">
                {recommendedAirports.map((airport) => {
                  const isSelected = draftCode === airport.code;
                  return (
                    <li key={airport.code}>
                      <div
                        ref={isSelected ? selectedAirportCardRef : undefined}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        className={`airport-option-card ${isSelected ? "is-selected" : ""}`}
                        onClick={() => selectAirport(airport)}
                        onKeyDown={(event) => handleOptionKeyDown(event, airport)}
                      >
                        <div className="airport-option-card-head">
                          <div className="airport-code-chip">{airport.code}</div>
                          <div className="airport-recommend-chip">추천</div>
                          <span className={`airport-radio ${isSelected ? "is-selected" : ""}`} aria-hidden="true" />
                        </div>
                        <h5>{airport.nameKo}</h5>
                        {airport.nameEn ? <p className="airport-name-en">{airport.nameEn}</p> : null}
                        {renderLocationHint(airport)}
                        {renderAirlines(airport)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {!loading && !errorMessage && otherAirports.length > 0 ? (
            <section className="airport-drawer-section" aria-label="기타 공항">
              <h4>기타 공항</h4>
              <ul className="airport-option-list">
                {otherAirports.map((airport) => {
                  const isSelected = draftCode === airport.code;
                  return (
                    <li key={airport.code}>
                      <div
                        ref={isSelected ? selectedAirportCardRef : undefined}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        className={`airport-option-card ${isSelected ? "is-selected" : ""}`}
                        onClick={() => selectAirport(airport)}
                        onKeyDown={(event) => handleOptionKeyDown(event, airport)}
                      >
                        <div className="airport-option-card-head">
                          <div className="airport-code-chip">{airport.code}</div>
                          <span className={`airport-radio ${isSelected ? "is-selected" : ""}`} aria-hidden="true" />
                        </div>
                        <h5>{airport.nameKo}</h5>
                        {airport.nameEn ? <p className="airport-name-en">{airport.nameEn}</p> : null}
                        {renderLocationHint(airport)}
                        {renderAirlines(airport)}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {!loading && !errorMessage && filteredAirports.length === 0 ? (
            <section className="airport-drawer-empty">
              <p>검색 결과가 없습니다.</p>
            </section>
          ) : null}
        </div>

        {selectedAirport && hasPickedAirport ? (
          <footer className="airport-drawer-footer">
            <div className="airport-drawer-selection-card">
              <img className="airport-drawer-selection-icon" src={airportIcon} alt="" aria-hidden="true" />
              <div className="airport-drawer-selection-body">
                <p className="airport-drawer-selection-label">선택한 공항</p>
                <p className="airport-drawer-selection-value">{selectedAirportDisplay}</p>
              </div>
            </div>
            <label className="airport-drawer-sync-checkbox">
              <input
                type="checkbox"
                checked={syncBothAirports}
                onChange={(event) => setSyncBothAirports(event.target.checked)}
              />
              <span>{syncBothAirportsLabel}</span>
            </label>
            <button
              type="button"
              className="airport-drawer-confirm"
              onClick={() => {
                onConfirm(selectedAirport, { syncBothAirports });
              }}
            >
              {targetLabel}으로 정하기
            </button>
          </footer>
        ) : null}
      </aside>
    </div>
  );
}
