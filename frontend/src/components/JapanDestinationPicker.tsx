import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft } from "lucide-react";

import japanMapSvgMarkup from "../assets/japan_resize.svg?raw";
import travelSelectIllust from "../assets/travel_select_illust.png";
import { getRegionImages } from "../lib/destinationImages";
import {
  PREFECTURES,
  PREFECTURE_ENGLISH_BY_CODE,
  PREFECTURE_FEATURE_BY_CODE,
  REGION_BY_ID,
  REGION_DATA,
  toPrefectureImageSrc,
  type PrefectureOption,
  type RegionId
} from "../lib/prefectures";

interface RegionIntro {
  heading: string;
  description: string;
  tags: readonly string[];
  imageSrc: string;
  imageAlt: string;
}

interface PrefectureCardData {
  english: string;
  description: string;
  highlights: readonly string[];
  imageSrc: string;
  imageAlt: string;
}

const PREFECTURE_BY_CODE = new Map(PREFECTURES.map((prefecture) => [prefecture.code, prefecture]));
const REGION_CLASS_NAMES = REGION_DATA.map((region) => `jp-region-${region.id.replace("_", "-")}`);
const REGION_BADGE_POSITION: Record<RegionId, { left: string; top: string }> = {
  hokkaido: { left: "75%", top: "10%" },
  tohoku: { left: "83%", top: "45%" },
  kanto: { left: "81%", top: "63%" },
  chubu: { left: "48%", top: "50%" },
  kansai: { left: "43%", top: "63%" },
  chugoku: { left: "27%", top: "65%" },
  shikoku: { left: "40%", top: "90%" },
  kyushu_okinawa: { left: "47%", top: "95%" }
};

const REGION_HOVER_PATH_IDS_BY_ID: Record<RegionId, readonly string[]> = {
  hokkaido: [],
  tohoku: ["path1", "path2", "path36", "path37"],
  kanto: ["path8", "path9", "path10", "path11", "path40"],
  chubu: ["path12", "path13", "path14", "path15", "path16", "path17", "path18", "path41"],
  kansai: ["path19", "path20", "path21", "path22", "path23"],
  chugoku: ["path24", "path25", "path26"],
  shikoku: ["path27", "path28", "path29"],
  kyushu_okinawa: ["path30", "path31", "path32", "path33", "path34", "path35"]
};

const REGION_ID_BY_HOVER_PATH_ID = new Map<string, RegionId>();
for (const [regionId, pathIds] of Object.entries(REGION_HOVER_PATH_IDS_BY_ID) as Array<[RegionId, readonly string[]]>) {
  for (const pathId of pathIds) {
    REGION_ID_BY_HOVER_PATH_ID.set(pathId, regionId);
  }
}

const REGION_ENGLISH_LABEL: Record<RegionId, string> = {
  hokkaido: "Hokkaido",
  tohoku: "Tohoku",
  kanto: "Kanto",
  chubu: "Chubu",
  kansai: "Kansai",
  chugoku: "Chugoku",
  shikoku: "Shikoku",
  kyushu_okinawa: "Kyushu / Okinawa"
};

const REGION_INTRO_DATA: Record<RegionId, RegionIntro> = {
  hokkaido: {
    heading: "넓은 대자연과 겨울 축제, 풍부한 먹거리가 중심인 지방입니다.",
    description: "사계절마다 다른 풍경과 다채로운 체험이 기다리고 있습니다.",
    tags: ["자연", "온천", "미식", "전통문화"],
    imageSrc: getRegionImages("hokkaido")[0].url,
    imageAlt: "홋카이도 풍경"
  },
  tohoku: {
    heading: "깊은 자연과 전통 축제, 온천과 눈 풍경이 매력적인 곳입니다.",
    description: "자연 속 드라이브와 지역 식문화를 함께 즐길 수 있습니다.",
    tags: ["자연", "온천", "로컬음식", "전통"],
    imageSrc: getRegionImages("tohoku")[0].url,
    imageAlt: "도호쿠 풍경"
  },
  kanto: {
    heading: "일본의 수도권이자 트렌디한 도심과 근교 휴양지가 조화를 이룹니다.",
    description: "도시 관광, 쇼핑, 미식, 당일치기 근교 여행을 모두 담기 좋습니다.",
    tags: ["도시", "쇼핑", "미식", "근교여행"],
    imageSrc: getRegionImages("kanto")[0].url,
    imageAlt: "간토 풍경"
  },
  chubu: {
    heading: "웅장한 알프스 지형과 장인 정신이 깃든 곳입니다.",
    description: "풍경 중심 일정과 테마 여행을 구성하기 좋은 지역입니다.",
    tags: ["풍경", "역사", "온천", "자연"],
    imageSrc: getRegionImages("chubu")[0].url,
    imageAlt: "주부 풍경"
  },
  kansai: {
    heading: "천 년의 역사와 독보적인 식도락 문화가 살아 숨 쉬는 서일본의 중심입니다.",
    description: "사찰, 미식, 야경 등 다양한 취향을 한 번에 만족시킬 수 있습니다.",
    tags: ["문화", "미식", "야경", "도시"],
    imageSrc: getRegionImages("kansai")[0].url,
    imageAlt: "간사이 풍경"
  },
  chugoku: {
    heading: "잔잔한 세토내해와 독특한 신화, 역사적 유산이 깊은 지방입니다.",
    description: "조용한 동선으로 깊이 있는 여행을 만들기에 적합합니다.",
    tags: ["역사", "바다", "온천", "자연"],
    imageSrc: getRegionImages("chugoku")[0].url,
    imageAlt: "주고쿠 풍경"
  },
  shikoku: {
    heading: "예술의 섬들과 영적인 순례길이 있어 고즈넉한 매력이 있습니다.",
    description: "드라이브 코스와 자연 경관을 중심으로 편안한 일정이 가능합니다.",
    tags: ["섬여행", "드라이브", "자연", "미식"],
    imageSrc: getRegionImages("shikoku")[0].url,
    imageAlt: "시코쿠 풍경"
  },
  kyushu_okinawa: {
    heading: "웅장한 화산 지형, 이국적인 역사, 아열대 휴양지가 모여 있습니다.",
    description: "온천, 해안, 지역 문화까지 폭넓은 테마를 담아낼 수 있습니다.",
    tags: ["온천", "바다", "자연", "로컬문화"],
    imageSrc: getRegionImages("kyushu_okinawa")[0].url,
    imageAlt: "규슈 오키나와 풍경"
  }
};

interface JapanDestinationPickerProps {
  value: string;
  onChange: (destination: string) => void;
  mode?: "region" | "prefecture";
  onProceedToPrefectureStep?: () => void;
  onBackToRegionStep?: () => void;
  onProceedToDetailsStep?: () => void;
  onStartManualPlan?: () => void;
  // 직접 일정을 만드는 중인지와 만들지 못한 이유
  manualPlanPending?: boolean;
  manualPlanError?: string | null;
}

function fitViewBox(mapSvg: SVGSVGElement, pathElements: SVGPathElement[], padding: number) {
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
      // skip invalid bounds
    }
  }

  if (Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY)) {
    const width = Math.max(1, maxX - minX + padding * 2);
    const height = Math.max(1, maxY - minY + padding * 2);
    mapSvg.setAttribute("viewBox", `${minX - padding} ${minY - padding} ${width} ${height}`);
  }
}

function updateOkinawaInsetPosition(mapSvg: SVGSVGElement, board: HTMLDivElement, mapContainer: HTMLDivElement) {
  const okinawaPath = mapSvg.querySelector<SVGPathElement>("#JP-47");
  if (!okinawaPath) {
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
    board.style.setProperty("--jp-okinawa-center-x", `${((centerX / containerRect.width) * 100).toFixed(2)}%`);
    board.style.setProperty("--jp-okinawa-center-y", `${((centerY / containerRect.height) * 100).toFixed(2)}%`);
  } catch {
    // keep fallback css values
  }
}

export default function JapanDestinationPicker({
  value,
  onChange,
  mode = "region",
  onProceedToPrefectureStep,
  onBackToRegionStep,
  onProceedToDetailsStep,
  onStartManualPlan,
  manualPlanPending = false,
  manualPlanError = null
}: JapanDestinationPickerProps) {
  const isRegionMode = mode === "region";
  const isPrefectureMode = mode === "prefecture";
  const [openedRegionId, setOpenedRegionId] = useState<RegionId | null>(null);
  const [hoveredRegionId, setHoveredRegionId] = useState<RegionId | null>(null);
  const [showCreateStartPanel, setShowCreateStartPanel] = useState(false);
  const regionMapBoardRef = useRef<HTMLDivElement | null>(null);
  const regionMapContainerRef = useRef<HTMLDivElement | null>(null);

  const selectedPrefecture = useMemo(() => {
    const normalized = value.trim();
    if (!normalized) {
      return null;
    }
    return PREFECTURES.find((prefecture) => prefecture.value === normalized || prefecture.label === normalized) ?? null;
  }, [value]);

  const selectedRegionFromValue = useMemo(() => {
    const normalized = value.trim();
    if (!normalized) {
      return null;
    }
    const matchedRegion = REGION_DATA.find((region) => region.label === normalized);
    if (matchedRegion) {
      return matchedRegion;
    }
    if (selectedPrefecture) {
      return REGION_BY_ID.get(selectedPrefecture.regionId) ?? null;
    }
    return null;
  }, [selectedPrefecture, value]);

  const activeRegionId = openedRegionId ?? selectedPrefecture?.regionId ?? selectedRegionFromValue?.id ?? null;
  const activeRegion = activeRegionId ? REGION_BY_ID.get(activeRegionId) ?? null : null;
  const selectedCode = selectedPrefecture?.code ?? null;
  const focusedRegion = hoveredRegionId ? REGION_BY_ID.get(hoveredRegionId) ?? null : null;
  const focusedRegionPosition = focusedRegion ? REGION_BADGE_POSITION[focusedRegion.id] : null;
  const previewRegion = activeRegion ?? REGION_BY_ID.get("hokkaido") ?? null;
  const previewIntro = previewRegion ? REGION_INTRO_DATA[previewRegion.id] : null;
  const regionPreviewTitle = activeRegion?.label ?? "지방을 선택해 주세요";
  const regionPreviewEnglish = previewRegion ? REGION_ENGLISH_LABEL[previewRegion.id] : "Japan Region";
  const regionPreviewDotClass = previewRegion ? `jp-region-preview-dot--${previewRegion.id.replace("_", "-")}` : "";
  const regionDescriptionHeading = previewIntro?.heading ?? "지방 정보를 불러오지 못했습니다.";
  const regionTags = previewIntro?.tags ?? [];
  const canProceedToPrefectureStep = activeRegion !== null;
  const activePrefectures = activeRegion?.prefectures ?? [];
  const hasPrefectureSelection = selectedPrefecture !== null;
  const selectedPrefectureCardData = selectedPrefecture ? toPrefectureCardData(selectedPrefecture) : null;
  const activeRegionDotClass = activeRegion
    ? `jp-prefecture-stage-region-dot--${activeRegion.id.replace("_", "-")}`
    : "jp-prefecture-stage-region-dot--default";
  const startPanelTitle = selectedPrefecture ? `${selectedPrefecture.label} 여행을 어떻게 시작할까요?` : "여행을 어떻게 시작할까요?";

  function toPrefectureCardData(prefecture: PrefectureOption): PrefectureCardData {
    const regionIntro = REGION_INTRO_DATA[prefecture.regionId];
    const preset = PREFECTURE_FEATURE_BY_CODE[prefecture.code];
    const english = PREFECTURE_ENGLISH_BY_CODE[prefecture.code] ?? prefecture.label;
    const defaultHighlightA = regionIntro?.tags[0] ?? "여행";
    const defaultHighlightB = regionIntro?.tags[1] ?? "명소";
    const imageSrc = toPrefectureImageSrc(prefecture);
    return {
      english,
      description: preset?.description ?? `${prefecture.label}만의 매력을 발견해 보세요`,
      highlights: preset?.highlights ?? [defaultHighlightA, defaultHighlightB],
      imageSrc,
      imageAlt: `${prefecture.label} 풍경`
    };
  }

  function handleSelectPrefecture(prefecture: PrefectureOption) {
    setOpenedRegionId(prefecture.regionId);
    if (selectedCode === prefecture.code) {
      const region = REGION_BY_ID.get(prefecture.regionId);
      onChange(region?.label ?? "");
      return;
    }
    onChange(prefecture.value);
  }

  function handleSelectRegion(regionId: RegionId) {
    setOpenedRegionId(regionId);
    const selectedRegion = REGION_BY_ID.get(regionId);
    if (!selectedRegion) {
      return;
    }
    if (isRegionMode) {
      onChange(selectedRegion.label);
      return;
    }
    if (selectedPrefecture && selectedPrefecture.regionId !== regionId) {
      onChange("");
    }
  }

  useEffect(() => {
    if (!isRegionMode) {
      return;
    }

    const board = regionMapBoardRef.current;
    const container = regionMapContainerRef.current;
    if (!board || !container) {
      return;
    }

    const mapSvg = container.querySelector("svg");
    if (!mapSvg) {
      return;
    }

    const paths = Array.from(mapSvg.querySelectorAll<SVGPathElement>("path[id^='JP-']"));
    fitViewBox(mapSvg, paths, 6);
    mapSvg.setAttribute("width", "100%");
    mapSvg.setAttribute("height", "100%");
    mapSvg.setAttribute("preserveAspectRatio", "xMidYMid meet");

    for (const path of paths) {
      const normalizedCode = path.id.replace("JP-", "").padStart(2, "0");
      const prefecture = PREFECTURE_BY_CODE.get(normalizedCode);

      path.classList.add("jp-map-prefecture");
      path.classList.remove(...REGION_CLASS_NAMES);
      path.classList.remove("jp-map-prefecture--region", "jp-map-prefecture--detail");
      path.classList.remove("is-selected", "is-region-active", "is-detail-candidate", "is-detail-muted");
      path.onclick = null;
      path.onmouseenter = null;
      path.onmouseleave = null;

      if (!prefecture) {
        continue;
      }

      path.classList.add(`jp-region-${prefecture.regionId.replace("_", "-")}`);

      path.classList.add("jp-map-prefecture--region");
      if (activeRegionId && prefecture.regionId === activeRegionId) {
        path.classList.add("is-region-active");
      }
      path.onclick = () => handleSelectRegion(prefecture.regionId);

      path.onmouseenter = () => setHoveredRegionId(prefecture.regionId);
      path.onmouseleave = () => setHoveredRegionId((prev) => (prev === prefecture.regionId ? null : prev));
    }

    for (const [pathId, regionId] of REGION_ID_BY_HOVER_PATH_ID) {
      const path = mapSvg.querySelector<SVGPathElement>(`#${pathId}`);
      if (!path) {
        continue;
      }
      path.style.pointerEvents = "stroke";
      path.onmouseenter = () => setHoveredRegionId(regionId);
      path.onmouseleave = () => setHoveredRegionId((prev) => (prev === regionId ? null : prev));
    }

    const syncInset = () => updateOkinawaInsetPosition(mapSvg, board, container);
    syncInset();
    const rafId = window.requestAnimationFrame(syncInset);
    window.addEventListener("resize", syncInset);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", syncInset);
    };
  }, [activeRegionId, isRegionMode]);

  useEffect(() => {
    if (!isRegionMode) {
      setHoveredRegionId(null);
    }
  }, [isRegionMode]);

  useEffect(() => {
    if (!isPrefectureMode) {
      setShowCreateStartPanel(false);
      return;
    }
    if (!hasPrefectureSelection) {
      setShowCreateStartPanel(false);
    }
  }, [hasPrefectureSelection, isPrefectureMode, selectedCode]);

  if (isPrefectureMode) {
    return (
      <section className="jp-prefecture-stage">
        <header className="jp-prefecture-stage-header">
          <button type="button" className="jp-prefecture-back-button" onClick={onBackToRegionStep} aria-label="지방 선택으로 돌아가기">
            <ChevronLeft className="jp-prefecture-back-icon" aria-hidden="true" />
          </button>
          <div className="jp-prefecture-stage-copy">
            <span className={`jp-prefecture-stage-region-dot ${activeRegionDotClass}`} aria-hidden="true" />
            <p className="jp-prefecture-stage-region">{activeRegion?.label ?? "도도부현"}</p>
            <p className="jp-prefecture-stage-guide">방문할 도도부현을 선택해 주세요</p>
          </div>
        </header>

        <div className="jp-prefecture-stage-layout">
          <section className="jp-prefecture-catalog">
            {activePrefectures.length > 0 ? (
              <div className="jp-prefecture-card-grid" role="list" aria-label={`${activeRegion?.label ?? "선택"} 선택 가능한 도도부현`}>
                {activePrefectures.map((prefecture) => {
                  const cardData = toPrefectureCardData(prefecture);
                  const isSelected = selectedCode === prefecture.code;
                  return (
                    <button
                      key={prefecture.code}
                      type="button"
                      className={`jp-prefecture-card ${isSelected ? "is-selected" : ""}`}
                      onClick={() => handleSelectPrefecture(prefecture)}
                      role="listitem"
                    >
                      <div className="jp-prefecture-card-media">
                        <img className="jp-prefecture-card-image" src={cardData.imageSrc} alt={cardData.imageAlt} loading="lazy" />
                        <span className={`jp-prefecture-card-check ${isSelected ? "is-selected" : ""}`} aria-hidden="true">
                          <Check className="jp-prefecture-card-check-icon" aria-hidden="true" />
                        </span>
                        <div className="jp-prefecture-card-overlay">
                          <p className="jp-prefecture-card-name">{prefecture.label}</p>
                          <p className="jp-prefecture-card-english">{cardData.english}</p>
                        </div>
                      </div>
                      <div className="jp-prefecture-card-body">
                        <p className="jp-prefecture-card-description">{cardData.description}</p>
                        <div className="jp-prefecture-card-tags">
                          {cardData.highlights.map((highlight) => (
                            <span key={highlight} className="jp-prefecture-card-tag">
                              {highlight}
                            </span>
                          ))}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="jp-empty-text">지방을 다시 선택해 주세요.</p>
            )}
          </section>

          <aside className={`jp-prefecture-summary-panel ${showCreateStartPanel ? "is-start-mode" : ""}`} aria-label="선택한 도도부현">
            {showCreateStartPanel && hasPrefectureSelection ? (
              <section className="jp-prefecture-start-panel">
                <div className="jp-prefecture-start-main">
                  <div className="jp-prefecture-start-copy">
                    <p className="jp-prefecture-start-title">{startPanelTitle}</p>
                    <p className="jp-prefecture-start-description">
                      아직 어디로 갈지 고민된다면
                      <br />
                      인기 여행지와 AI 추천 코스를 먼저
                      <br />
                      확인해보세요.
                    </p>
                  </div>
                  <div className="jp-prefecture-start-visual">
                    <img className="jp-prefecture-start-illust" src={travelSelectIllust} alt="" loading="lazy" />
                  </div>
                </div>

                <div className="jp-prefecture-start-actions">
                  <div className="jp-prefecture-start-action-card is-ai">
                    <button
                      type="button"
                      className="primary-button jp-prefecture-start-ai-button"
                      disabled={manualPlanPending}
                      onClick={onProceedToDetailsStep}
                    >
                      AI 추천 코스 보기
                    </button>
                    <p className="jp-prefecture-start-helper">
                      여행 스타일과 선호도를 입력하면
                      <br />
                      <span className="jp-prefecture-start-helper-highlight">AI가 맞춤 일정을 추천</span>해 드려요
                    </p>
                  </div>

                  <div className="jp-prefecture-start-or-divider" aria-hidden="true">
                    <span>또는</span>
                  </div>

                  <div className="jp-prefecture-start-action-card is-manual">
                    <button
                      type="button"
                      className="secondary-button jp-prefecture-start-manual-button"
                      disabled={manualPlanPending}
                      onClick={onStartManualPlan}
                    >
                      {manualPlanPending ? "일정을 만드는 중..." : "직접 일정 만들기"}
                    </button>
                    <p className="jp-prefecture-start-helper jp-prefecture-start-helper--manual">
                      <span className="jp-prefecture-start-helper-muted">추가 정보 입력 없이</span>
                      <br />
                      <strong>바로 일정을 직접 구성</strong>할 수 있어요
                    </p>
                    {manualPlanError ? <p className="jp-prefecture-start-error">{manualPlanError}</p> : null}
                  </div>
                </div>

                <button type="button" className="jp-prefecture-start-reset-button" onClick={() => setShowCreateStartPanel(false)}>
                  {"\u2190 도도부현 다시 선택하기"}
                </button>
              </section>
            ) : (
              <>
                <header className="jp-prefecture-summary-head">
                  <span className="jp-prefecture-summary-pin" aria-hidden="true">
                    <svg viewBox="0 0 24 24" role="presentation" focusable="false">
                      <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Zm0-7.8a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z" />
                    </svg>
                  </span>
                  <p className="jp-prefecture-summary-title">선택한 도도부현</p>
                </header>

                <div className="jp-prefecture-summary-body">
                  {selectedPrefecture && selectedPrefectureCardData ? (
                    <div className="jp-prefecture-summary-item">
                      <img
                        className="jp-prefecture-summary-thumb"
                        src={selectedPrefectureCardData.imageSrc}
                        alt={selectedPrefectureCardData.imageAlt}
                        loading="lazy"
                      />
                      <div className="jp-prefecture-summary-copy">
                        <p className="jp-prefecture-summary-name">{selectedPrefecture.label}</p>
                        <p className="jp-prefecture-summary-meta">{selectedPrefectureCardData.highlights.join(", ")}</p>
                      </div>
                    </div>
                  ) : (
                    <div className="jp-prefecture-summary-empty">
                      <span className="jp-prefecture-summary-empty-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" role="presentation" focusable="false">
                          <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Zm0-7.8a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z" />
                        </svg>
                      </span>
                      <p className="jp-prefecture-summary-empty-title">아직 선택된 도도부현이 없습니다</p>
                      <p className="jp-prefecture-summary-empty-description">카드를 클릭하여 선택하세요</p>
                    </div>
                  )}
                </div>

                <footer className="jp-prefecture-summary-foot">
                  <button
                    type="button"
                    className="primary-button jp-prefecture-summary-action"
                    disabled={!hasPrefectureSelection}
                    onClick={() => setShowCreateStartPanel(true)}
                  >
                    <span>일정 만들기</span>
                  </button>
                </footer>
              </>
            )}
          </aside>
        </div>
      </section>
    );
  }

  return (
    <div className="jp-destination-picker jp-destination-picker--region-step">
      <section className="jp-map-card jp-map-card--region">
        <div className="jp-map-card-header">
          <div className="jp-map-card-header-copy">
            <p className="input-title jp-map-title">지방 선택</p>
            <p className="jp-map-subtitle">먼저 여행할 지방을 선택해 주세요.</p>
          </div>
        </div>

        <div className="jp-map-board" ref={regionMapBoardRef}>
          <div
            ref={regionMapContainerRef}
            className="jp-map-svg-wrap jp-map-svg-wrap--region"
            dangerouslySetInnerHTML={{ __html: japanMapSvgMarkup }}
          />
          {focusedRegion && focusedRegionPosition ? (
            <div className="jp-region-focus-badge" style={{ left: focusedRegionPosition.left, top: focusedRegionPosition.top }}>
              <span className="jp-region-focus-icon" aria-hidden="true">
                <Check className="jp-region-focus-icon-svg" aria-hidden="true" />
              </span>
              <span>{focusedRegion.label}</span>
            </div>
          ) : null}
        </div>

        <div className="jp-map-legend" role="list" aria-label="일본 지방 범례">
          {REGION_DATA.map((region) => (
            <button
              key={region.id}
              type="button"
              className={`jp-map-legend-item ${activeRegionId === region.id ? "is-active" : ""}`}
              role="listitem"
              onClick={() => handleSelectRegion(region.id)}
            >
              <span className={`jp-map-legend-dot jp-map-legend-dot--${region.id.replace("_", "-")}`} aria-hidden="true" />
              {region.label}
            </button>
          ))}
        </div>
      </section>

      <div className="jp-right-column">
        <section className="jp-selector-card jp-selector-card--region-preview">
          <div className="jp-region-preview-hero">
            <img
              className="jp-region-preview-image"
              src={previewIntro?.imageSrc}
              alt={previewIntro?.imageAlt ?? "Region"}
            />
            <div className="jp-region-preview-overlay">
              <p className="jp-region-preview-en">
                <span className={`jp-region-preview-dot ${regionPreviewDotClass}`} aria-hidden="true" />
                {regionPreviewEnglish}
              </p>
              <p className={`jp-region-preview-title ${activeRegion ? "is-selected" : ""}`}>{regionPreviewTitle}</p>
            </div>
          </div>

          <div className="jp-region-preview-body">
            <p className="jp-region-intro-heading">{regionDescriptionHeading}</p>

            <div className="jp-region-intro-tags" role="list" aria-label="여행 키워드">
              {regionTags.map((tag) => (
                <span key={tag} className="jp-region-intro-tag" role="listitem">
                  <Check className="jp-region-intro-tag-icon" aria-hidden="true" />
                  {tag}
                </span>
              ))}
            </div>

            <div className="jp-region-step-prefectures">
              <p className="jp-region-include-title">
                <span className="jp-region-include-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" role="presentation" focusable="false">
                    <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Zm0-7.8a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z" />
                  </svg>
                </span>
                {"\ub3c4\ub3c4\ubd80\ud604"}
              </p>
              {activeRegion ? (
                <div className="jp-region-step-prefecture-list" role="list" aria-label="도도부현 목록">
                  {activeRegion.prefectures.map((prefecture) => (
                    <span key={prefecture.code} className="jp-prefecture-chip jp-prefecture-chip--static" role="listitem">
                      {prefecture.label}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="jp-empty-text">{"\uba3c\uc800 \uc9c0\ub3c4\uc5d0\uc11c \uad8c\uc5ed\uc744 \uc120\ud0dd\ud574 \uc8fc\uc138\uc694."}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            className="primary-button jp-region-step-next"
            disabled={!canProceedToPrefectureStep}
            onClick={onProceedToPrefectureStep}
          >
            <span>{"\ub2e4\uc74c: \ub3c4\ub3c4\ubd80\ud604 \uc120\ud0dd"}</span>
            <span className="jp-region-step-next-arrow" aria-hidden="true">
              {"\u2192"}
            </span>
          </button>
        </section>
      </div>
    </div>
  );
}
