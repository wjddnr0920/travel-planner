import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import japanMapSvgMarkup from "../assets/japan.svg?raw";
import kyushuMapSvgMarkup from "../assets/kyushu.svg?raw";
import sapporoIntroImage from "../assets/sapporo.jpg";

type RegionId =
  | "hokkaido"
  | "tohoku"
  | "kanto"
  | "chubu"
  | "kansai"
  | "chugoku"
  | "shikoku"
  | "kyushu_okinawa";

interface PrefectureOption {
  code: string;
  label: string;
  value: string;
  regionId: RegionId;
}

interface RegionOption {
  id: RegionId;
  label: string;
  prefectures: PrefectureOption[];
}

interface RegionIntro {
  heading: string;
  description: string;
  tags: readonly string[];
  imageSrc: string;
  imageAlt: string;
}

const REGION_DATA: RegionOption[] = [
  {
    id: "hokkaido",
    label: "홋카이도",
    prefectures: [{ code: "01", label: "홋카이도", value: "홋카이도", regionId: "hokkaido" }]
  },
  {
    id: "tohoku",
    label: "도호쿠",
    prefectures: [
      { code: "02", label: "아오모리", value: "아오모리", regionId: "tohoku" },
      { code: "03", label: "이와테", value: "이와테", regionId: "tohoku" },
      { code: "04", label: "미야기", value: "미야기", regionId: "tohoku" },
      { code: "05", label: "아키타", value: "아키타", regionId: "tohoku" },
      { code: "06", label: "야마가타", value: "야마가타", regionId: "tohoku" },
      { code: "07", label: "후쿠시마", value: "후쿠시마", regionId: "tohoku" }
    ]
  },
  {
    id: "kanto",
    label: "간토",
    prefectures: [
      { code: "08", label: "이바라키", value: "이바라키", regionId: "kanto" },
      { code: "09", label: "도치기", value: "도치기", regionId: "kanto" },
      { code: "10", label: "군마", value: "군마", regionId: "kanto" },
      { code: "11", label: "사이타마", value: "사이타마", regionId: "kanto" },
      { code: "12", label: "지바", value: "지바", regionId: "kanto" },
      { code: "13", label: "도쿄도", value: "도쿄도", regionId: "kanto" },
      { code: "14", label: "가나가와", value: "가나가와", regionId: "kanto" }
    ]
  },
  {
    id: "chubu",
    label: "주부",
    prefectures: [
      { code: "15", label: "니가타", value: "니가타", regionId: "chubu" },
      { code: "16", label: "도야마", value: "도야마", regionId: "chubu" },
      { code: "17", label: "이시카와", value: "이시카와", regionId: "chubu" },
      { code: "18", label: "후쿠이", value: "후쿠이", regionId: "chubu" },
      { code: "19", label: "야마나시", value: "야마나시", regionId: "chubu" },
      { code: "20", label: "나가노", value: "나가노", regionId: "chubu" },
      { code: "21", label: "기후", value: "기후", regionId: "chubu" },
      { code: "22", label: "시즈오카", value: "시즈오카", regionId: "chubu" },
      { code: "23", label: "아이치", value: "아이치", regionId: "chubu" }
    ]
  },
  {
    id: "kansai",
    label: "간사이",
    prefectures: [
      { code: "24", label: "미에", value: "미에", regionId: "kansai" },
      { code: "25", label: "시가", value: "시가", regionId: "kansai" },
      { code: "26", label: "교토부", value: "교토부", regionId: "kansai" },
      { code: "27", label: "오사카부", value: "오사카부", regionId: "kansai" },
      { code: "28", label: "효고", value: "효고", regionId: "kansai" },
      { code: "29", label: "나라", value: "나라", regionId: "kansai" },
      { code: "30", label: "와카야마", value: "와카야마", regionId: "kansai" }
    ]
  },
  {
    id: "chugoku",
    label: "주고쿠",
    prefectures: [
      { code: "31", label: "돗토리", value: "돗토리", regionId: "chugoku" },
      { code: "32", label: "시마네", value: "시마네", regionId: "chugoku" },
      { code: "33", label: "오카야마", value: "오카야마", regionId: "chugoku" },
      { code: "34", label: "히로시마", value: "히로시마", regionId: "chugoku" },
      { code: "35", label: "야마구치", value: "야마구치", regionId: "chugoku" }
    ]
  },
  {
    id: "shikoku",
    label: "시코쿠",
    prefectures: [
      { code: "36", label: "도쿠시마", value: "도쿠시마", regionId: "shikoku" },
      { code: "37", label: "가가와", value: "가가와", regionId: "shikoku" },
      { code: "38", label: "에히메", value: "에히메", regionId: "shikoku" },
      { code: "39", label: "고치", value: "고치", regionId: "shikoku" }
    ]
  },
  {
    id: "kyushu_okinawa",
    label: "규슈/오키나와",
    prefectures: [
      { code: "40", label: "후쿠오카", value: "후쿠오카", regionId: "kyushu_okinawa" },
      { code: "41", label: "사가", value: "사가", regionId: "kyushu_okinawa" },
      { code: "42", label: "나가사키", value: "나가사키", regionId: "kyushu_okinawa" },
      { code: "43", label: "구마모토", value: "구마모토", regionId: "kyushu_okinawa" },
      { code: "44", label: "오이타", value: "오이타", regionId: "kyushu_okinawa" },
      { code: "45", label: "미야자키", value: "미야자키", regionId: "kyushu_okinawa" },
      { code: "46", label: "가고시마", value: "가고시마", regionId: "kyushu_okinawa" },
      { code: "47", label: "오키나와", value: "오키나와", regionId: "kyushu_okinawa" }
    ]
  }
];

const PREFECTURES = REGION_DATA.flatMap((region) => region.prefectures);
const PREFECTURE_BY_CODE = new Map(PREFECTURES.map((prefecture) => [prefecture.code, prefecture]));
const REGION_BY_ID = new Map(REGION_DATA.map((region) => [region.id, region]));
const REGION_CLASS_NAMES = REGION_DATA.map((region) => `jp-region-${region.id.replace("_", "-")}`);
const REGION_INTRO_DATA: Partial<Record<RegionId, RegionIntro>> = {
  hokkaido: {
    heading: "자연과 미식이 사계절 내내 살아 있는 지역",
    description:
      "탁 트인 대지와 설경, 풍부한 온천과 신선한 해산물이 어우러져 여유롭고 깊이 있는 여행을 즐길 수 있는 매력적인 지역입니다.",
    tags: ["자연", "온천", "미식", "전통문화", "액티비티"],
    imageSrc: sapporoIntroImage,
    imageAlt: "홋카이도 자연 풍경"
  }
};
const DETAIL_PATH_INDEXES_BY_REGION: Record<RegionId, readonly number[]> = {
  hokkaido: [],
  tohoku: [1, 2, 36, 37],
  kanto: [8, 9, 10, 11, 40],
  chubu: [12, 13, 14, 15, 16, 17, 18, 41],
  kansai: [19, 20, 21, 22, 23],
  chugoku: [24, 25, 26],
  shikoku: [27, 28, 29],
  kyushu_okinawa: [30, 31, 32, 33, 34, 35]
};
const DETAIL_PATH_ID_SET_BY_REGION = new Map(
  REGION_DATA.map((region) => [
    region.id,
    new Set(DETAIL_PATH_INDEXES_BY_REGION[region.id].map((index) => `path${index}`))
  ])
);
const REGION_BADGE_POSITION: Record<RegionId, { left: string; top: string }> = {
  hokkaido: { left: "76%", top: "18%" },
  tohoku: { left: "69%", top: "34%" },
  kanto: { left: "68%", top: "47%" },
  chubu: { left: "58%", top: "56%" },
  kansai: { left: "53%", top: "64%" },
  chugoku: { left: "42%", top: "66%" },
  shikoku: { left: "50%", top: "73%" },
  kyushu_okinawa: { left: "33%", top: "80%" }
};

interface JapanDestinationPickerProps {
  value: string;
  onChange: (destination: string) => void;
}

export default function JapanDestinationPicker({ value, onChange }: JapanDestinationPickerProps) {
  const [openedRegionId, setOpenedRegionId] = useState<RegionId | null>(null);
  const [hoveredCode, setHoveredCode] = useState<string | null>(null);
  const regionMapBoardRef = useRef<HTMLDivElement | null>(null);
  const regionMapContainerRef = useRef<HTMLDivElement | null>(null);
  const detailMapContainerRef = useRef<HTMLDivElement | null>(null);

  const selectedPrefecture = useMemo(() => {
    const normalized = value.trim();
    if (!normalized) {
      return null;
    }
    return PREFECTURES.find((prefecture) => prefecture.value === normalized) ?? null;
  }, [value]);

  const activeRegionId = openedRegionId ?? selectedPrefecture?.regionId ?? null;
  const activeRegion = activeRegionId ? REGION_BY_ID.get(activeRegionId) ?? null : null;
  const detailMapSvgMarkup = activeRegionId === "kyushu_okinawa" ? kyushuMapSvgMarkup : japanMapSvgMarkup;
  const shouldBlindOtherRegions = activeRegionId !== null && activeRegionId !== "kyushu_okinawa";
  const hoveredPrefecture = hoveredCode ? PREFECTURE_BY_CODE.get(hoveredCode) ?? null : null;
  const hoveredRegion = hoveredPrefecture ? REGION_BY_ID.get(hoveredPrefecture.regionId) ?? null : null;
  const focusedRegion = hoveredRegion ?? activeRegion;
  const focusedRegionPosition = focusedRegion ? REGION_BADGE_POSITION[focusedRegion.id] : null;
  const selectedCode = selectedPrefecture?.code ?? null;
  const selectedPrefectureLabel = selectedPrefecture?.label ?? "";
  const activeRegionIntro = activeRegionId ? REGION_INTRO_DATA[activeRegionId] ?? null : null;

  function handleSelectPrefecture(prefecture: PrefectureOption) {
    setOpenedRegionId(prefecture.regionId);
    onChange(prefecture.value);
  }

  function handleSelectRegion(regionId: RegionId, clearPrefecture: boolean) {
    setOpenedRegionId(regionId);
    if (clearPrefecture && selectedPrefecture && selectedPrefecture.regionId !== regionId) {
      onChange("");
    }
  }

  function handleClearSelection() {
    setOpenedRegionId(null);
    onChange("");
  }

  function fitViewBox(
    mapSvg: SVGSVGElement,
    pathElements: SVGPathElement[],
    padding: number
  ) {
    if (pathElements.length === 0) {
      return;
    }
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const path of pathElements) {
      try {
        const box = path.getBBox();
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.width);
        maxY = Math.max(maxY, box.y + box.height);
      } catch {
        // Ignore invalid path bounds and proceed with the rest.
      }
    }

    if (Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY)) {
      const width = Math.max(1, maxX - minX + padding * 2);
      const height = Math.max(1, maxY - minY + padding * 2);
      mapSvg.setAttribute("viewBox", `${minX - padding} ${minY - padding} ${width} ${height}`);
    }
  }

  function updateOkinawaInsetPosition(mapSvg: SVGSVGElement) {
    const board = regionMapBoardRef.current;
    const mapContainer = regionMapContainerRef.current;
    if (!board) {
      return;
    }
    const okinawaPath = mapSvg.querySelector<SVGPathElement>("#JP-47");
    if (!okinawaPath || !mapContainer) {
      return;
    }
    try {
      const islandRect = okinawaPath.getBoundingClientRect();
      const containerRect = mapContainer.getBoundingClientRect();
      if (containerRect.width <= 0 || containerRect.height <= 0) {
        return;
      }
      const centerX = islandRect.left + islandRect.width / 2 - containerRect.left;
      const centerY = islandRect.top + islandRect.height / 2 - containerRect.top;
      const centerXPercent = (centerX / containerRect.width) * 100;
      const centerYPercent = (centerY / containerRect.height) * 100;
      board.style.setProperty("--jp-okinawa-center-x", `${centerXPercent.toFixed(2)}%`);
      board.style.setProperty("--jp-okinawa-center-y", `${centerYPercent.toFixed(2)}%`);
    } catch {
      // Ignore inset positioning failures and keep CSS fallback values.
    }
  }

  useEffect(() => {
    const container = regionMapContainerRef.current;
    if (!container) {
      return;
    }
    const mapSvg = container.querySelector("svg");
    if (!mapSvg) {
      return;
    }

    const paths = Array.from(mapSvg.querySelectorAll<SVGPathElement>("path[id^='JP-']"));
    fitViewBox(mapSvg, paths, 18);

    mapSvg.setAttribute("width", "100%");
    mapSvg.setAttribute("height", "100%");
    mapSvg.setAttribute("preserveAspectRatio", "xMidYMid meet");

    for (const path of paths) {
      const normalizedCode = path.id.replace("JP-", "").padStart(2, "0");
      const prefecture = PREFECTURE_BY_CODE.get(normalizedCode);

      path.classList.add("jp-map-prefecture", "jp-map-prefecture--region");
      path.classList.remove(...REGION_CLASS_NAMES);
      path.classList.remove("is-selected", "is-region-active", "is-detail-candidate", "is-detail-muted");
      path.onclick = null;
      path.onmouseenter = null;
      path.onmouseleave = null;

      if (!prefecture) {
        continue;
      }

      const regionClassName = `jp-region-${prefecture.regionId.replace("_", "-")}`;
      path.classList.add(regionClassName);
      if (activeRegionId && prefecture.regionId === activeRegionId) {
        path.classList.add("is-region-active");
      }

      path.onclick = () => {
        handleSelectRegion(prefecture.regionId, true);
      };
      path.onmouseenter = () => {
        setHoveredCode(normalizedCode);
      };
      path.onmouseleave = () => {
        setHoveredCode((prev) => (prev === normalizedCode ? null : prev));
      };
    }

    const syncInset = () => {
      updateOkinawaInsetPosition(mapSvg);
    };
    syncInset();
    const rafId = window.requestAnimationFrame(syncInset);
    window.addEventListener("resize", syncInset);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", syncInset);
    };
  }, [activeRegionId]);

  useLayoutEffect(() => {
    const container = detailMapContainerRef.current;
    if (!container) {
      return;
    }
    container.style.visibility = "hidden";
    const mapSvg = container.querySelector("svg");
    if (!mapSvg) {
      container.style.visibility = "";
      return;
    }

    const paths = Array.from(mapSvg.querySelectorAll<SVGPathElement>("path[id^='JP-']"));
    const detailPaths = Array.from(mapSvg.querySelectorAll<SVGPathElement>("path[id^='path']"));
    const activePaths: SVGPathElement[] = [];
    const visibleDetailPathIds = activeRegionId
      ? DETAIL_PATH_ID_SET_BY_REGION.get(activeRegionId) ?? new Set<string>()
      : null;

    for (const path of paths) {
      const normalizedCode = path.id.replace("JP-", "").padStart(2, "0");
      const prefecture = PREFECTURE_BY_CODE.get(normalizedCode);

      path.classList.add("jp-map-prefecture", "jp-map-prefecture--detail");
      path.classList.remove(...REGION_CLASS_NAMES);
      path.classList.remove("is-selected", "is-region-active", "is-detail-candidate", "is-detail-muted");
      path.onclick = null;
      path.onmouseenter = null;
      path.onmouseleave = null;

      if (!prefecture) {
        path.classList.add("is-detail-muted");
        continue;
      }

      const regionClassName = `jp-region-${prefecture.regionId.replace("_", "-")}`;
      path.classList.add(regionClassName);
      const isInActiveRegion = activeRegionId ? prefecture.regionId === activeRegionId : false;

      if (!isInActiveRegion) {
        if (shouldBlindOtherRegions) {
          path.classList.add("is-detail-muted");
        }
        continue;
      }

      activePaths.push(path);
      path.classList.add("is-detail-candidate");
      if (selectedCode === normalizedCode) {
        path.classList.add("is-selected");
      }

      path.onclick = () => {
        handleSelectPrefecture(prefecture);
      };
      path.onmouseenter = () => {
        setHoveredCode(normalizedCode);
      };
      path.onmouseleave = () => {
        setHoveredCode((prev) => (prev === normalizedCode ? null : prev));
      };
    }

    for (const path of detailPaths) {
      if (!/^path\d+$/i.test(path.id)) {
        continue;
      }

      path.classList.add("jp-map-prefecture--detail");
      path.classList.remove("is-selected", "is-region-active", "is-detail-candidate", "is-detail-muted");
      path.onclick = null;
      path.onmouseenter = null;
      path.onmouseleave = null;

      if (!visibleDetailPathIds) {
        continue;
      }

      if (!visibleDetailPathIds.has(path.id)) {
        path.classList.add("is-detail-muted");
      } else {
        activePaths.push(path);
      }
    }

    fitViewBox(mapSvg, activePaths.length > 0 ? activePaths : paths, activePaths.length > 0 ? 16 : 18);
    mapSvg.setAttribute("width", "100%");
    mapSvg.setAttribute("height", "100%");
    mapSvg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    container.style.visibility = "";

    return () => {
      container.style.visibility = "";
    };
  }, [activeRegionId, selectedCode, shouldBlindOtherRegions]);

  return (
    <div className="jp-destination-picker">
      <section className="jp-map-card jp-map-card--region">
        <div className="jp-map-card-header">
          <p className="input-title jp-map-title">권역 선택 지도 (8개 권역)</p>
          <p className="jp-map-subtitle">지역을 선택하면 상세 정보를 확인할 수 있어요.</p>
        </div>
        <div className="jp-map-board" ref={regionMapBoardRef}>
          <div
            ref={regionMapContainerRef}
            className="jp-map-svg-wrap jp-map-svg-wrap--region"
            dangerouslySetInnerHTML={{ __html: japanMapSvgMarkup }}
          />
          {focusedRegion && focusedRegionPosition ? (
            <div
              className="jp-region-focus-badge"
              style={{ left: focusedRegionPosition.left, top: focusedRegionPosition.top }}
            >
              <span className="jp-region-focus-icon" aria-hidden="true">
                {"\u2713"}
              </span>
              <span>{focusedRegion.label}</span>
            </div>
          ) : null}
        </div>
        <div className="jp-map-legend" role="list" aria-label="일본 권역 범례">
          {REGION_DATA.map((region) => (
            <span key={region.id} className="jp-map-legend-item" role="listitem">
              <span
                className={`jp-map-legend-dot jp-map-legend-dot--${region.id.replace("_", "-")}`}
                aria-hidden="true"
              />
              {region.label}
            </span>
          ))}
        </div>
        <p className="jp-map-caption">
          {hoveredRegion
            ? `${hoveredRegion.label} 권역 선택`
            : activeRegion
              ? `선택된 권역: ${activeRegion.label}`
              : "지도에서 8개 권역 중 하나를 선택해 주세요."}
        </p>
      </section>

      <div className="jp-right-column">
        <section className="jp-map-card jp-map-card--detail">
          <p className="input-title">세부 지역 선택 지도</p>
          <div
            ref={detailMapContainerRef}
            className="jp-map-svg-wrap jp-map-svg-wrap--detail"
            dangerouslySetInnerHTML={{ __html: detailMapSvgMarkup }}
          />
          <div
            className={`jp-detail-selection-card jp-detail-selection-card--${
              activeRegionId ? activeRegionId.replace("_", "-") : "default"
            }`}
            role="status"
            aria-live="polite"
          >
            <div className="jp-detail-selection-current">
              <span className="jp-detail-selection-pin" aria-hidden="true">
                <svg viewBox="0 0 24 24" focusable="false">
                  <path d="M12 2c-3.314 0-6 2.686-6 6 0 4.496 6 13 6 13s6-8.504 6-13c0-3.314-2.686-6-6-6z" />
                  <circle cx="12" cy="8" r="2.4" />
                </svg>
              </span>
              <div>
                <p className="jp-detail-selection-label">선택한 지역</p>
                <p className="jp-detail-selection-name">{selectedPrefectureLabel}</p>
              </div>
            </div>
            <p className="jp-detail-selection-guide">지역을 클릭하면 선택할 수 있어요.</p>
          </div>
        </section>

        <section className="jp-selector-card jp-selector-card--meta jp-selector-card--region-intro">
          <p className="input-title jp-region-intro-title">{activeRegion?.label ?? "대분류"} 소개</p>
          {activeRegionIntro ? (
            <>
              <div className="jp-region-intro-body">
                <img
                  className="jp-region-intro-image"
                  src={activeRegionIntro.imageSrc}
                  alt={activeRegionIntro.imageAlt}
                  loading="lazy"
                />
                <div className="jp-region-intro-copy">
                  <p className="jp-region-intro-heading">{activeRegionIntro.heading}</p>
                  <p className="jp-region-intro-description">{activeRegionIntro.description}</p>
                </div>
              </div>
              <div
                className="jp-region-intro-tags"
                role="list"
                aria-label={`${activeRegion?.label ?? "권역"} 여행 키워드`}
              >
                {activeRegionIntro.tags.map((tag) => (
                  <span key={tag} className="jp-region-intro-tag" role="listitem">
                    {tag}
                  </span>
                ))}
              </div>
            </>
          ) : (
            <p className="jp-empty-text">
              {activeRegion
                ? "현재는 홋카이도 소개만 준비되어 있습니다."
                : "지도에서 대분류를 선택하면 소개를 확인할 수 있어요."}
            </p>
          )}
        </section>

        <section className="jp-selector-card jp-selector-card--meta">
          <p className="input-title">도도부현</p>
          {activeRegion ? (
            <div className={`jp-prefecture-grid jp-prefecture-grid--${activeRegion.id.replace("_", "-")}`}>
              {activeRegion.prefectures.map((prefecture) => (
                <button
                  key={prefecture.code}
                  type="button"
                  className={`jp-prefecture-chip ${selectedPrefecture?.code === prefecture.code ? "active" : ""}`}
                  onClick={() => handleSelectPrefecture(prefecture)}
                >
                  {prefecture.label}
                </button>
              ))}
            </div>
          ) : (
            <p className="jp-empty-text">먼저 대분류를 선택해 주세요.</p>
          )}

          <div className="jp-selection-row">
            <span className={`jp-selected-value ${selectedPrefecture ? "is-selected" : ""}`}>
              선택된 여행지: {selectedPrefecture ? selectedPrefecture.label : "없음"}
            </span>
            {selectedPrefecture ? (
              <button type="button" className="jp-clear-button" onClick={handleClearSelection}>
                선택 해제
              </button>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
