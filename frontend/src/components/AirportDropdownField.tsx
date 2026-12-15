import { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";

import type { AirportOption } from "./AirportPickerDrawer";
import ReloadButton from "./ReloadButton";
import { matchesAirportKeyword } from "../lib/plannerHelpers";

interface AirportDropdownFieldProps {
  label: string;
  value: AirportOption | null;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  airports: AirportOption[];
  loading: boolean;
  errorMessage: string | null;
  // 공항 목록을 불러오지 못했을 때 다시 불러온다
  onReload: () => void;
  // 추천 공항 묶음 이름(예: "오사카 여행 추천 공항")
  recommendedTitle: string;
  // 반대쪽 칸에도 같은 공항을 넣는 체크의 문구
  syncLabel: string;
  // 칸을 열 때 그 체크를 켤지. 반대쪽 칸이 비어 있을 때만 켜서, 이미 고른 반대쪽 공항을 덮어쓰지 않는다
  syncByDefault: boolean;
  onPick: (airport: AirportOption, syncBoth: boolean) => void;
  onClear: (syncBoth: boolean) => void;
}

// 공항 칸. 누르면 칸 바로 아래에 같은 폭의 공항 목록 창이 겹쳐 뜨고(화면 아래로 넘치면 창 전체가 보이게 내린다),
// 완료를 누르거나 창 바깥을 누르거나 Esc를 누르면 닫힌다
export default function AirportDropdownField({
  label,
  value,
  open,
  onToggle,
  onClose,
  airports,
  loading,
  errorMessage,
  onReload,
  recommendedTitle,
  syncLabel,
  syncByDefault,
  onPick,
  onClear
}: AirportDropdownFieldProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [keyword, setKeyword] = useState("");
  const [syncBoth, setSyncBoth] = useState(true);

  // 칸을 열 때마다 검색어를 비우고 같은 공항 체크를 정한다. 연 동안 체크로 반대쪽 칸이 채워져도 체크는 그대로 둔다
  useEffect(() => {
    if (open) {
      setKeyword("");
      setSyncBoth(syncByDefault);
    }
  }, [open]);

  // 창이 화면 아래로 넘치면 창 전체가 보이게 필요한 만큼만 내린다.
  // 공항 목록은 처음 열 때 불러와서, 다 불러와 창이 커질 때도 다시 본다
  useEffect(() => {
    if (open) {
      dropdownRef.current!.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [open, loading]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current!.contains(event.target as Node)) {
        onClose();
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  const filteredAirports = useMemo(
    () => airports.filter((airport) => matchesAirportKeyword(airport, keyword)),
    [airports, keyword]
  );
  const recommendedAirports = filteredAirports.filter((airport) => airport.recommended);
  const otherAirports = filteredAirports.filter((airport) => !airport.recommended);

  // 공항 한 줄. 누르면 바로 칸에 들어간다
  function renderAirportRow(airport: AirportOption) {
    const isSelected = value?.code === airport.code;
    return (
      <button
        key={airport.code}
        type="button"
        className={`airport-dropdown-row ${isSelected ? "is-selected" : ""}`.trim()}
        aria-pressed={isSelected}
        onClick={() => onPick(airport, syncBoth)}
      >
        <span className="airport-dropdown-code">{airport.code}</span>
        <span className="airport-dropdown-text">
          <strong className="airport-dropdown-name">{airport.nameKo}</strong>
          {airport.locationHint ? <span className="airport-dropdown-hint">{airport.locationHint}</span> : null}
        </span>
        {airport.recommended ? <span className="airport-dropdown-badge">추천</span> : null}
        {isSelected ? <Check className="airport-dropdown-check" aria-hidden="true" /> : null}
      </button>
    );
  }

  return (
    <div ref={rootRef} className="trip-airport-field">
      <button
        type="button"
        className={`trip-airport-button ${open ? "is-open" : ""}`.trim()}
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="trip-airport-label">{label}</span>
        <strong className="trip-airport-name">{value?.nameKo ?? "선택 안 함"}</strong>
      </button>
      {open ? (
        <div ref={dropdownRef} className="airport-dropdown" role="dialog" aria-label={`${label} 고르기`}>
          <div className="airport-dropdown-search">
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

          <div className="airport-dropdown-list">
            {loading ? (
              <section className="airport-drawer-empty">
                <p>공항 목록을 불러오는 중입니다...</p>
              </section>
            ) : null}

            {!loading && errorMessage ? (
              <section className="airport-drawer-empty" role="alert">
                <p>{errorMessage}</p>
                <ReloadButton onClick={onReload} />
              </section>
            ) : null}

            {!loading && !errorMessage && recommendedAirports.length > 0 ? (
              <section className="airport-dropdown-group" aria-label="추천 공항">
                <p className="airport-dropdown-group-title">{recommendedTitle}</p>
                {recommendedAirports.map(renderAirportRow)}
              </section>
            ) : null}

            {!loading && !errorMessage && otherAirports.length > 0 ? (
              <section className="airport-dropdown-group" aria-label="기타 공항">
                <p className="airport-dropdown-group-title">기타 공항</p>
                {otherAirports.map(renderAirportRow)}
              </section>
            ) : null}

            {!loading && !errorMessage && filteredAirports.length === 0 ? (
              <section className="airport-drawer-empty">
                <p>검색 결과가 없습니다.</p>
              </section>
            ) : null}
          </div>

          <div className="airport-dropdown-footer">
            <label className="airport-drawer-sync-checkbox">
              <input type="checkbox" checked={syncBoth} onChange={(event) => setSyncBoth(event.target.checked)} />
              <span>{syncLabel}</span>
            </label>
            <div className="airport-dropdown-actions">
              <button type="button" className="airport-dropdown-clear" onClick={() => onClear(syncBoth)}>
                선택 안 함
              </button>
              <button type="button" className="trip-primary-button" onClick={onClose}>
                완료
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
