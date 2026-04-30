import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useState } from "react";

export type AirportSelectionTarget = "arrival" | "departure";

export interface AirportOption {
  code: string;
  nameKo: string;
  nameEn?: string;
  locationHint?: string;
  airlines: string[];
  recommended?: boolean;
}

interface AirportPickerDrawerProps {
  open: boolean;
  target: AirportSelectionTarget | null;
  airports: AirportOption[];
  loading?: boolean;
  errorMessage?: string | null;
  selectedAirportCode?: string;
  onClose: () => void;
  onConfirm: (airport: AirportOption) => void;
}

const CLOSE_ANIMATION_MS = 220;
const MAX_VISIBLE_AIRLINES = 3;

function matchesKeyword(airport: AirportOption, keyword: string): boolean {
  const value = keyword.trim().toLowerCase();
  if (!value) {
    return true;
  }

  return [airport.code, airport.nameKo, airport.nameEn ?? "", airport.locationHint ?? ""].some((field) =>
    field.toLowerCase().includes(value)
  );
}

export default function AirportPickerDrawer({
  open,
  target,
  airports,
  loading = false,
  errorMessage = null,
  selectedAirportCode,
  onClose,
  onConfirm
}: AirportPickerDrawerProps) {
  const [isMounted, setIsMounted] = useState(open);
  const [isClosing, setIsClosing] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [draftCode, setDraftCode] = useState<string | null>(selectedAirportCode ?? null);
  const [openAirlinePopoverCode, setOpenAirlinePopoverCode] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setIsMounted(true);
      setIsClosing(false);
      setKeyword("");
      setDraftCode(selectedAirportCode ?? null);
      setOpenAirlinePopoverCode(null);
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
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [open, onClose]);

  useEffect(() => {
    if (!openAirlinePopoverCode) {
      return;
    }

    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) {
        return;
      }
      if (target.closest(`[data-airline-popover-code="${openAirlinePopoverCode}"]`)) {
        return;
      }
      setOpenAirlinePopoverCode(null);
    };

    window.addEventListener("mousedown", handleOutsideClick);
    return () => window.removeEventListener("mousedown", handleOutsideClick);
  }, [openAirlinePopoverCode]);

  const filteredAirports = useMemo(
    () => airports.filter((airport) => matchesKeyword(airport, keyword)),
    [airports, keyword]
  );
  const recommendedAirports = filteredAirports.filter((airport) => airport.recommended);
  const otherAirports = filteredAirports.filter((airport) => !airport.recommended);
  const selectedAirport = airports.find((airport) => airport.code === draftCode) || null;

  function selectAirport(code: string) {
    setDraftCode(code);
    setOpenAirlinePopoverCode(null);
  }

  function handleOptionKeyDown(event: ReactKeyboardEvent<HTMLElement>, code: string) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      selectAirport(code);
    }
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
        {visibleAirlines.map((airline) => (
          <span key={`${airport.code}-${airline}`}>{airline}</span>
        ))}
        {hiddenAirlines.length > 0 ? (
          <div className="airport-airline-overflow-wrap" data-airline-popover-code={airport.code}>
            <button
              type="button"
              className={`airport-airline-overflow-trigger ${isPopoverOpen ? "is-open" : ""}`}
              onClick={(event) => {
                event.stopPropagation();
                setOpenAirlinePopoverCode((prev) => (prev === airport.code ? null : airport.code));
              }}
              onKeyDown={(event) => event.stopPropagation()}
              aria-haspopup="dialog"
              aria-expanded={isPopoverOpen}
              aria-label={`추가 항공사 ${hiddenAirlines.length}개 보기`}
            >
              +{hiddenAirlines.length}
            </button>
            {isPopoverOpen ? (
              <div
                className="airport-airline-popover"
                role="dialog"
                aria-label="생략된 항공사"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="airport-airline-popover-head">
                  <h6>추가 항공사</h6>
                  <button
                    type="button"
                    className="airport-airline-popover-close"
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenAirlinePopoverCode(null);
                    }}
                    onKeyDown={(event) => event.stopPropagation()}
                    aria-label="팝오버 닫기"
                  >
                    x
                  </button>
                </div>
                <div className="airport-airline-popover-list">
                  {hiddenAirlines.map((airline) => (
                    <span key={`${airport.code}-hidden-${airline}`}>{airline}</span>
                  ))}
                </div>
                <p className="airport-airline-popover-count">
                  총 {airport.airlines.length}개 항공사 중 추가 {hiddenAirlines.length}개
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  if (!isMounted) {
    return null;
  }

  const headerTitle = target === "departure" ? "출국 공항 선택" : "공항 선택";
  const headerSubtitle = target === "departure" ? "출발 공항을 변경하세요" : "출발/도착 공항을 변경하세요";

  return (
    <div
      className={`airport-drawer-root ${isClosing ? "is-closing" : "is-open"}`}
      role="dialog"
      aria-modal="true"
      aria-label={headerTitle}
    >
      <button type="button" className="airport-drawer-backdrop" onClick={onClose} aria-label="공항 선택 닫기" />
      <aside className="airport-drawer-panel">
        <header className="airport-drawer-header">
          <div>
            <h3>{headerTitle}</h3>
            <p>{headerSubtitle}</p>
          </div>
          <button type="button" className="airport-drawer-close" onClick={onClose} aria-label="닫기">
            x
          </button>
        </header>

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
              placeholder="공항명, 도시, 코드 검색..."
            />
          </label>
        </div>

        <div className="airport-drawer-content">
          {loading ? (
            <section className="airport-drawer-empty">
              <p>공항 목록을 불러오는 중입니다...</p>
            </section>
          ) : null}

          {!loading && errorMessage ? (
            <section className="airport-drawer-empty">
              <p>{errorMessage}</p>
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
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        className={`airport-option-card ${isSelected ? "is-selected" : ""}`}
                        onClick={() => selectAirport(airport.code)}
                        onKeyDown={(event) => handleOptionKeyDown(event, airport.code)}
                      >
                        <div className="airport-option-card-head">
                          <div className="airport-code-chip">{airport.code}</div>
                          <div className="airport-recommend-chip">추천</div>
                          <span className={`airport-radio ${isSelected ? "is-selected" : ""}`} aria-hidden="true" />
                        </div>
                        <h5>{airport.nameKo}</h5>
                        {airport.nameEn ? <p className="airport-name-en">{airport.nameEn}</p> : null}
                        {airport.locationHint ? <p className="airport-distance">{airport.locationHint}</p> : null}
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
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        className={`airport-option-card ${isSelected ? "is-selected" : ""}`}
                        onClick={() => selectAirport(airport.code)}
                        onKeyDown={(event) => handleOptionKeyDown(event, airport.code)}
                      >
                        <div className="airport-option-card-head">
                          <div className="airport-code-chip">{airport.code}</div>
                          <span className={`airport-radio ${isSelected ? "is-selected" : ""}`} aria-hidden="true" />
                        </div>
                        <h5>{airport.nameKo}</h5>
                        {airport.nameEn ? <p className="airport-name-en">{airport.nameEn}</p> : null}
                        {airport.locationHint ? <p className="airport-distance">{airport.locationHint}</p> : null}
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

        <footer className="airport-drawer-footer">
          <button
            type="button"
            className="airport-drawer-confirm"
            disabled={!selectedAirport}
            onClick={() => {
              if (!selectedAirport) {
                return;
              }
              onConfirm(selectedAirport);
            }}
          >
            {selectedAirport ? `${selectedAirport.nameKo} 선택` : "공항을 선택하세요"}
          </button>
        </footer>
      </aside>
    </div>
  );
}
