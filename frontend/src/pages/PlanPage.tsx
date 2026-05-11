import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import hotelIcon from "../assets/hotel.svg";
import planeArrivalIcon from "../assets/plane-arrival.svg";
import planeDepartureIcon from "../assets/plane-departure.svg";
import { listAirports } from "../api";
import AirportPickerDrawer, { type AirportOption, type AirportSelectionTarget } from "../components/AirportPickerDrawer";
import GooglePlanMap from "../components/GooglePlanMap";
import HotelPickerDrawer, { type HotelOption } from "../components/HotelPickerDrawer";
import type { FocusedHotelRequest, SelectedHotelMapPoint } from "../components/googlePlanMap/types";
import PlaceAutocompleteInput from "../components/PlaceAutocompleteInput";
import { usePlaceVisuals } from "../hooks/usePlaceVisuals";
import { dedupe, normalizeKeyword, resolveDayAnchors, toAirportOptions, toMapSearchDestination } from "../lib/plannerHelpers";
import type { DraftPlanResponse, EditableDay, PlaceRegistryItem, PlanRoutePoint } from "../types";

type AddedPlaceInput = { placeName: string; placeId: string; lat?: number; lng?: number };
type FocusedAirportRequest = { requestId: number; id: string; code: string; name: string; lat: number; lng: number };
type MapSelectedAirportRequest = { requestId: number; code: string };
type AnchorSelectionTarget = AirportSelectionTarget | "hotel";

export interface PlanPageProps {
  isLoading: boolean;
  statusMessage: string | null;
  result: DraftPlanResponse | null;
  editableDays: EditableDay[];
  placeRegistry: Record<string, PlaceRegistryItem>;
  mapCenterQuery: string;
  onMoveToDestinationSelection: () => void;
  onMoveToInfo: () => void;
  onRerunFromEdits: () => Promise<void>;
  onAddDay: () => void;
  onRemoveDay: (dayIndex: number) => void;
  onRemoveDayPlace: (dayIndex: number, placeIndex: number) => void;
  onReorderDayPlace: (dayIndex: number, fromIndex: number, toIndex: number) => void;
  onAddPlaceToDay: (dayIndex: number, placeName: string, placeId: string, lat?: number, lng?: number) => void;
  onApplyAirportSelection: (target: AirportSelectionTarget, airport: AirportOption) => void;
  onApplyHotelSelection: (hotel: HotelOption) => void;
}

export default function PlanPage({
  isLoading,
  statusMessage,
  result,
  editableDays,
  placeRegistry,
  mapCenterQuery,
  onMoveToDestinationSelection,
  onMoveToInfo,
  onRerunFromEdits,
  onAddDay,
  onRemoveDay,
  onRemoveDayPlace,
  onReorderDayPlace,
  onAddPlaceToDay,
  onApplyAirportSelection,
  onApplyHotelSelection
}: PlanPageProps) {
  const [selectedDayIndex, setSelectedDayIndex] = useState<number | null>(null);
  const [routeFitRequestId, setRouteFitRequestId] = useState(0);
  const [draggingStop, setDraggingStop] = useState<{ dayIndex: number; placeIndex: number } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ dayIndex: number; placeIndex: number } | null>(null);
  const [airportDrawerTarget, setAirportDrawerTarget] = useState<AirportSelectionTarget | null>(null);
  const [isHotelDrawerOpen, setIsHotelDrawerOpen] = useState(false);
  const [selectedAirports, setSelectedAirports] = useState<Partial<Record<AirportSelectionTarget, AirportOption>>>({});
  const [selectedHotel, setSelectedHotel] = useState<HotelOption | null>(null);
  const [airportOptions, setAirportOptions] = useState<AirportOption[]>([]);
  const [isAirportLoading, setIsAirportLoading] = useState(false);
  const [airportLoadError, setAirportLoadError] = useState<string | null>(null);
  const [focusedAirport, setFocusedAirport] = useState<FocusedAirportRequest | null>(null);
  const [mapSelectedAirport, setMapSelectedAirport] = useState<MapSelectedAirportRequest | null>(null);
  const [previewHotel, setPreviewHotel] = useState<HotelOption | null>(null);
  const [focusedHotel, setFocusedHotel] = useState<FocusedHotelRequest | null>(null);
  const focusedAirportRequestIdRef = useRef(0);
  const mapSelectedAirportRequestIdRef = useRef(0);
  const focusedHotelRequestIdRef = useRef(0);

  useEffect(() => {
    if (editableDays.length === 0) {
      setSelectedDayIndex(null);
      return;
    }
    setSelectedDayIndex((prev) =>
      prev && editableDays.some((day) => day.dayIndex === prev) ? prev : editableDays[0].dayIndex
    );
  }, [editableDays]);

  const openAirportDrawer = useCallback((target: AirportSelectionTarget) => {
    setIsHotelDrawerOpen(false);
    setMapSelectedAirport(null);
    setAirportDrawerTarget(target);
  }, []);

  const openHotelDrawer = useCallback(() => {
    setMapSelectedAirport(null);
    setAirportDrawerTarget(null);
    setPreviewHotel(selectedHotel);
    setIsHotelDrawerOpen(true);
  }, [selectedHotel]);

  const openAnchorPicker = useCallback(
    (target: AnchorSelectionTarget | null) => {
      if (target === "hotel") {
        openHotelDrawer();
        return;
      }
      if (target) {
        openAirportDrawer(target);
      }
    },
    [openAirportDrawer, openHotelDrawer]
  );

  useEffect(() => {
    if (airportDrawerTarget === null) {
      return;
    }

    const controller = new AbortController();
    let active = true;
    setIsAirportLoading(true);
    setAirportLoadError(null);

    listAirports({ limit: 500, signal: controller.signal })
      .then(async (rows) => {
        if (!active || controller.signal.aborted) {
          return;
        }
        const options = await toAirportOptions(rows, mapCenterQuery, controller.signal);
        if (!active || controller.signal.aborted) {
          return;
        }
        setAirportOptions(options);
      })
      .catch((error) => {
        if (!active || controller.signal.aborted) {
          return;
        }
        const message = error instanceof Error ? error.message : "공항 목록을 불러오지 못했습니다.";
        setAirportLoadError(message);
      })
      .finally(() => {
        if (!active) {
          return;
        }
        setIsAirportLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [airportDrawerTarget, mapCenterQuery]);

  const selectedDay = useMemo(
    () => editableDays.find((day) => day.dayIndex === selectedDayIndex) || null,
    [editableDays, selectedDayIndex]
  );

  const draftPlan = result?.draft_plan;
  const hotelAnchor = (draftPlan?.hotel_query || "").trim();
  const arrivalAnchor = (draftPlan?.arrival_airport_query || "").trim();
  const departureAnchor = (draftPlan?.departure_airport_query || "").trim();
  const emptyGuideTextByType = {
    hotel: "여행 중 머무를 숙소를 추가하세요.",
    arrival: "일본에 도착하는 공항을 추가하세요.",
    departure: "한국으로 돌아가는 공항을 추가하세요."
  } as const;
  const displayNameByQuery = useMemo(() => {
    const out = new Map<string, string>();
    for (const record of Object.values(placeRegistry || {})) {
      const query = (record?.query || "").trim();
      if (!query || out.has(query)) {
        continue;
      }
      const displayName = (record?.display_name ?? "").trim();
      if (!displayName) {
        continue;
      }
      out.set(query, displayName);
    }
    return out;
  }, [placeRegistry]);
  const selectedArrivalAirport = selectedAirports.arrival;
  const selectedDepartureAirport = selectedAirports.departure;
  const hotelAnchorDisplay = selectedHotel?.name || displayNameByQuery.get(hotelAnchor) || hotelAnchor || "";
  const arrivalAnchorDisplay =
    selectedArrivalAirport?.nameKo || displayNameByQuery.get(arrivalAnchor) || arrivalAnchor || "";
  const departureAnchorDisplay =
    selectedDepartureAirport?.nameKo || displayNameByQuery.get(departureAnchor) || departureAnchor || "";
  const currentDrawerAirportCode = airportDrawerTarget ? (selectedAirports[airportDrawerTarget]?.code ?? "").trim() : "";
  const currentDrawerAirportName = (
    airportDrawerTarget === "arrival"
      ? arrivalAnchorDisplay
      : airportDrawerTarget === "departure"
      ? departureAnchorDisplay
      : ""
  ).trim();
  const normalizedCurrentDrawerAirportCode = normalizeKeyword(currentDrawerAirportCode);
  const normalizedCurrentDrawerAirportName = normalizeKeyword(currentDrawerAirportName);
  const linkedHotelAnchor = hotelAnchorDisplay;
  const linkedArrivalAnchor = arrivalAnchorDisplay;
  const linkedDepartureAnchor = departureAnchorDisplay;
  const lastDayIndex = useMemo(
    () => editableDays.reduce((max, day) => Math.max(max, day.dayIndex), 0),
    [editableDays]
  );
  const airportDirectoryPoints = useMemo(() => {
    const out: Array<{ id: string; code: string; name: string; lat: number; lng: number; recommended: boolean }> = [];
    for (const airport of airportOptions) {
      if (typeof airport.lat !== "number" || typeof airport.lng !== "number") {
        continue;
      }
      if (airportDrawerTarget !== null) {
        const normalizedAirportCode = normalizeKeyword(airport.code);
        const normalizedAirportName = normalizeKeyword(airport.nameKo);
        const matchesCurrentByCode =
          normalizedCurrentDrawerAirportCode.length > 0 && normalizedAirportCode === normalizedCurrentDrawerAirportCode;
        const matchesCurrentByName =
          normalizedCurrentDrawerAirportCode.length === 0 &&
          normalizedCurrentDrawerAirportName.length > 0 &&
          normalizedAirportName === normalizedCurrentDrawerAirportName;
        if (matchesCurrentByCode || matchesCurrentByName) {
          continue;
        }
      }
      out.push({
        id: airport.code,
        code: airport.code,
        name: airport.nameKo,
        lat: airport.lat,
        lng: airport.lng,
        recommended: airport.recommended === true
      });
    }
    return out;
  }, [
    airportOptions,
    airportDrawerTarget,
    normalizedCurrentDrawerAirportCode,
    normalizedCurrentDrawerAirportName
  ]);
  const handleFocusAirportOnMap = useCallback((airport: AirportOption) => {
    if (typeof airport.lat !== "number" || typeof airport.lng !== "number") {
      return;
    }
    focusedAirportRequestIdRef.current += 1;
    setFocusedAirport({
      requestId: focusedAirportRequestIdRef.current,
      id: airport.code,
      code: airport.code,
      name: airport.nameKo,
      lat: airport.lat,
      lng: airport.lng
    });
  }, []);
  const handleSelectAirportFromMap = useCallback(
    (airportCode: string) => {
      if (!airportDrawerTarget) {
        return;
      }
      const nextCode = airportCode.trim();
      if (!nextCode) {
        return;
      }
      mapSelectedAirportRequestIdRef.current += 1;
      setMapSelectedAirport({
        requestId: mapSelectedAirportRequestIdRef.current,
        code: nextCode
      });
    },
    [airportDrawerTarget]
  );
  const activeHotelForMap = isHotelDrawerOpen ? (previewHotel ?? selectedHotel) : selectedHotel;
  const selectedHotelPoint = useMemo<SelectedHotelMapPoint | null>(() => {
    if (!activeHotelForMap) {
      return null;
    }
    if (typeof activeHotelForMap.lat !== "number" || typeof activeHotelForMap.lng !== "number") {
      return null;
    }
    const placeId = activeHotelForMap.placeId.trim();
    const placeName = activeHotelForMap.name.trim();
    if (!placeId || !placeName) {
      return null;
    }
    return {
      placeId,
      placeName,
      lat: activeHotelForMap.lat,
      lng: activeHotelForMap.lng
    };
  }, [activeHotelForMap]);
  const handleFocusHotelOnMap = useCallback((hotel: HotelOption) => {
    if (typeof hotel.lat !== "number" || typeof hotel.lng !== "number") {
      return;
    }
    const placeId = hotel.placeId.trim();
    const placeName = hotel.name.trim();
    if (!placeId || !placeName) {
      return;
    }
    setPreviewHotel(hotel);
    focusedHotelRequestIdRef.current += 1;
    setFocusedHotel({
      requestId: focusedHotelRequestIdRef.current,
      placeId,
      placeName,
      lat: hotel.lat,
      lng: hotel.lng
    });
  }, []);

  const scheduleInfoRows = [
    {
      key: "hotel",
      typeClass: "hotel",
      iconSrc: hotelIcon,
      iconAlt: "숙소 아이콘",
      label: "숙소",
      value: hotelAnchorDisplay,
      isEmpty: !hotelAnchorDisplay,
      emptyGuide: emptyGuideTextByType.hotel,
      changeTarget: "hotel" as const
    },
    {
      key: "arrival",
      typeClass: "arrival",
      iconSrc: planeArrivalIcon,
      iconAlt: "입국 공항 아이콘",
      label: "입국 공항",
      value: arrivalAnchorDisplay,
      isEmpty: !arrivalAnchorDisplay,
      emptyGuide: emptyGuideTextByType.arrival,
      changeTarget: "arrival" as const
    },
    {
      key: "departure",
      typeClass: "departure",
      iconSrc: planeDepartureIcon,
      iconAlt: "출국 공항 아이콘",
      label: "출국 공항",
      value: departureAnchorDisplay,
      isEmpty: !departureAnchorDisplay,
      emptyGuide: emptyGuideTextByType.departure,
      changeTarget: "departure" as const
    }
  ];

  const mapDayPoints = useMemo<PlanRoutePoint[]>(() => {
    if (!selectedDay) {
      return [];
    }
    const anchors = resolveDayAnchors(
      selectedDay,
      lastDayIndex,
      linkedHotelAnchor,
      linkedArrivalAnchor,
      linkedDepartureAnchor
    );
    const points: PlanRoutePoint[] = [];
    const startPointType: PlanRoutePoint["pointType"] = selectedDay.dayIndex === 1 ? "airport" : "hotel";
    const endPointType: PlanRoutePoint["pointType"] =
      selectedDay.dayIndex === lastDayIndex ? "airport" : "hotel";
    const appendPoint = (placeId: string, placeName: string, pointType: PlanRoutePoint["pointType"]) => {
      const normalizedPlaceId = placeId.trim();
      const normalizedPlaceName = placeName.trim();
      if (!normalizedPlaceId) {
        return;
      }
      if (!normalizedPlaceName) {
        return;
      }
      const place = placeRegistry[normalizedPlaceId];
      if (typeof place?.lat !== "number" || typeof place?.lng !== "number") {
        return;
      }
      points.push({
        placeId: normalizedPlaceId,
        placeName: normalizedPlaceName,
        lat: place.lat,
        lng: place.lng,
        pointType
      });
    };

    appendPoint(selectedDay.startPlaceId, anchors.start, startPointType);
    for (let index = 0; index < selectedDay.places.length; index += 1) {
      appendPoint(selectedDay.placeIds[index] || "", selectedDay.places[index], "attraction");
    }
    appendPoint(selectedDay.endPlaceId, anchors.end, endPointType);
    return points;
  }, [
    selectedDay,
    lastDayIndex,
    linkedHotelAnchor,
    linkedArrivalAnchor,
    linkedDepartureAnchor,
    placeRegistry
  ]);

  const allPlaceNames = useMemo(
    () =>
      dedupe(
        editableDays.flatMap((day) => {
          const anchors = resolveDayAnchors(
            day,
            lastDayIndex,
            linkedHotelAnchor,
            linkedArrivalAnchor,
            linkedDepartureAnchor
          );
          return [anchors.start, ...day.places, anchors.end];
        })
      ),
    [
      editableDays,
      lastDayIndex,
      linkedHotelAnchor,
      linkedArrivalAnchor,
      linkedDepartureAnchor
    ]
  );
  const placeVisuals = usePlaceVisuals({
    placeNames: allPlaceNames,
    placeRegistry,
    fallbackQuery: mapCenterQuery
  });

  const summary = useMemo(() => {
    const dayCount = editableDays.length;
    const totalPlaces = editableDays.reduce((acc, day) => acc + day.places.length, 0);
    return { dayCount, totalPlaces };
  }, [editableDays]);
  const hasEditablePlan = editableDays.length > 0;

  const selectedDayNumber = selectedDay?.dayIndex ?? null;
  const handleAddPlaceFromMap = useCallback(
    ({ placeName, placeId, lat, lng }: AddedPlaceInput) => {
      if (selectedDayNumber === null) {
        return;
      }
      onAddPlaceToDay(selectedDayNumber, placeName, placeId, lat, lng);
    },
    [selectedDayNumber, onAddPlaceToDay]
  );
  const handleFitDayOnMap = useCallback((dayIndex: number) => {
    setSelectedDayIndex(dayIndex);
    setRouteFitRequestId((prev) => prev + 1);
  }, []);
  const handleRemoveDayWithAirportAnchors = useCallback(
    (dayIndex: number) => {
      if (editableDays.length <= 1) {
        return;
      }
      const isFirstDay = dayIndex === 1;
      const isLastDay = dayIndex === lastDayIndex;
      onRemoveDay(dayIndex);
      if (isFirstDay && selectedArrivalAirport) {
        onApplyAirportSelection("arrival", selectedArrivalAirport);
      }
      if (isLastDay && selectedDepartureAirport) {
        onApplyAirportSelection("departure", selectedDepartureAirport);
      }
    },
    [
      editableDays.length,
      lastDayIndex,
      onApplyAirportSelection,
      onRemoveDay,
      selectedArrivalAirport,
      selectedDepartureAirport
    ]
  );

  function getStopVisual(
    placeName: string,
    seedKey: string
  ): { rating: number | null; userRatingsTotal: number | null; thumbSrc: string } {
    const visual = placeVisuals[placeName];
    const thumbSrc =
      visual?.photoUrl ??
      `https://picsum.photos/seed/${encodeURIComponent(`${mapCenterQuery}-${seedKey}-${placeName}`)}/420/270`;
    return {
      rating: visual?.rating ?? null,
      userRatingsTotal: visual?.userRatingsTotal ?? null,
      thumbSrc
    };
  }

  function renderStopMeta(rating: number | null, userRatingsTotal: number | null) {
    if (rating === null) {
      return <div className="stop-meta">평점/리뷰 정보 없음</div>;
    }

    return (
      <div className="stop-meta">
        <span className="stop-rating-star">★</span>
        <span className="stop-rating-value">{rating.toFixed(1)}</span>
        <span className="stop-rating-count">({(userRatingsTotal ?? 0).toLocaleString()})</span>
      </div>
    );
  }

  function beginDrag(dayIndex: number, placeIndex: number, event: DragEvent<HTMLLIElement>) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", `${dayIndex}:${placeIndex}`);
    setDraggingStop({ dayIndex, placeIndex });
    setDropTarget({ dayIndex, placeIndex });
  }

  function setDragOverTarget(dayIndex: number, placeIndex: number, event: DragEvent<HTMLElement>) {
    if (!draggingStop || draggingStop.dayIndex !== dayIndex) {
      return;
    }
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setDropTarget((prev) => {
      if (prev?.dayIndex === dayIndex && prev.placeIndex === placeIndex) {
        return prev;
      }
      return { dayIndex, placeIndex };
    });
  }

  function completeDrop(dayIndex: number, toIndex: number, event: DragEvent<HTMLElement>) {
    if (!draggingStop || draggingStop.dayIndex !== dayIndex) {
      return;
    }
    event.preventDefault();
    if (draggingStop.placeIndex !== toIndex) {
      onReorderDayPlace(dayIndex, draggingStop.placeIndex, toIndex);
    }
    setDraggingStop(null);
    setDropTarget(null);
  }

  function finishDrag() {
    setDraggingStop(null);
    setDropTarget(null);
  }

  return (
    <main className="page-stack plan-page">
      <div className="plan-layout">
        <div className="plan-sidebar-overlay">
          <aside className="plan-sidebar">
          <div className="plan-sidebar-head">
            <div>
              <p className="plan-sidebar-brand">JOURNEY</p>
              <h2>일정 계획 및 수정</h2>
            </div>
            <div className="plan-sidebar-head-actions">
              <button type="button" className="secondary-button" onClick={onMoveToDestinationSelection}>
                여행지 선택으로
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={onRerunFromEdits}
                disabled={isLoading || editableDays.length === 0}
              >
              재최적화
              </button>
            </div>
          </div>

          <div className="board-summary">
            <p>일정 일수: {summary.dayCount}일</p>
            <p>총 장소 수: {summary.totalPlaces}개</p>
          </div>
          {statusMessage ? <p className="status-message">{statusMessage}</p> : null}

          {hasEditablePlan ? (
            <section className="schedule-info-card" aria-label="일정 정보">
              <div className="schedule-info-head">
                <h3>일정 정보</h3>
              </div>
              <ul className="schedule-info-list">
                {scheduleInfoRows.map((row) => (
                  <li key={row.key} className={`schedule-info-item schedule-info-item-${row.typeClass}`}>
                    <div className="schedule-info-main">
                      <span className={`schedule-info-icon-wrap schedule-info-icon-wrap-${row.typeClass}`}>
                        <img className="schedule-info-icon" src={row.iconSrc} alt={row.iconAlt} />
                      </span>
                      <p className="schedule-info-label">{row.label}</p>
                      <p className={`schedule-info-value ${row.isEmpty ? "is-empty" : ""}`}>
                        {row.isEmpty ? row.emptyGuide : row.value}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="schedule-info-change-button"
                      onClick={() => {
                        openAnchorPicker(row.changeTarget);
                      }}
                      disabled={!row.changeTarget}
                    >
                      {row.isEmpty ? "추가" : "변경"}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {hasEditablePlan ? (
            <div className="itinerary-stack">
              {editableDays.map((day) => {
                const isSelected = selectedDayIndex === day.dayIndex;
                const anchors = resolveDayAnchors(
                  day,
                  lastDayIndex,
                  linkedHotelAnchor,
                  linkedArrivalAnchor,
                  linkedDepartureAnchor
                );
                const isStartDropTarget =
                  dropTarget?.dayIndex === day.dayIndex && dropTarget.placeIndex === 0;
                const isEndDropTarget =
                  dropTarget?.dayIndex === day.dayIndex && dropTarget.placeIndex === day.places.length;
                const startAnchorMeta =
                  day.dayIndex === 1
                    ? {
                        type: "arrival" as const,
                        changeTarget: "arrival" as const,
                        label: "입국 공항",
                        buttonLabel: "공항 변경",
                        iconSrc: planeArrivalIcon,
                        iconAlt: "입국 공항 아이콘"
                      }
                    : {
                        type: "hotel" as const,
                        changeTarget: "hotel" as const,
                        label: "숙소",
                        buttonLabel: "숙소 변경",
                        iconSrc: hotelIcon,
                        iconAlt: "숙소 아이콘"
                      };
                const endAnchorMeta =
                  day.dayIndex === lastDayIndex
                    ? {
                        type: "departure" as const,
                        changeTarget: "departure" as const,
                        label: "출국 공항",
                        buttonLabel: "공항 변경",
                        iconSrc: planeDepartureIcon,
                        iconAlt: "출국 공항 아이콘"
                      }
                    : {
                        type: "hotel" as const,
                        changeTarget: "hotel" as const,
                        label: "숙소",
                        buttonLabel: "숙소 변경",
                        iconSrc: hotelIcon,
                        iconAlt: "숙소 아이콘"
                      };
                return (
                  <article key={day.dayIndex} className={`itinerary-section ${isSelected ? "active" : ""}`}>
                    <div className="itinerary-header">
                      <button
                        type="button"
                        className="day-select-button"
                        onClick={() => setSelectedDayIndex(day.dayIndex)}
                      >
                        <span className="itinerary-caret">⌄</span>
                        <strong>{day.dayIndex}일차</strong>
                      </button>
                      <div className="day-header-actions">
                      <button
                        type="button"
                        className={`day-fit-map-button ${selectedDayIndex === day.dayIndex ? "is-active" : ""}`}
                        onClick={() => handleFitDayOnMap(day.dayIndex)}
                        aria-label={`${day.dayIndex}일차 전체 위치 보기`}
                      >
                        전체 위치 보기
                      </button>
                      <button
                        type="button"
                        className="day-remove-button"
                        onClick={() => handleRemoveDayWithAirportAnchors(day.dayIndex)}
                        disabled={editableDays.length <= 1}
                      >
                        일정 삭제
                      </button>
                      </div>
                    </div>

                    <p className="itinerary-reason">{day.reason || "일차 자동 채우기 · 경로 최적화를 적용했습니다."}</p>

                    <ul className="itinerary-stop-list">
                      <li
                        className={`itinerary-stop-item itinerary-stop-item-anchor ${
                          isStartDropTarget ? "is-drop-target" : ""
                        }`}
                        onDragOver={(event) => setDragOverTarget(day.dayIndex, 0, event)}
                        onDrop={(event) => completeDrop(day.dayIndex, 0, event)}
                      >
                        <div className={`anchor-card anchor-card-${startAnchorMeta.type}`}>
                          <div className="anchor-card-icon-wrap">
                            <img className="anchor-card-icon" src={startAnchorMeta.iconSrc} alt={startAnchorMeta.iconAlt} />
                          </div>
                          <div className="anchor-card-content">
                            <p className="anchor-card-label">{startAnchorMeta.label}</p>
                            {anchors.start ? <h4 className="anchor-card-title">{anchors.start}</h4> : null}
                          </div>
                          <div className="anchor-card-actions">
                            <button
                              type="button"
                              className="anchor-change-button"
                              onClick={() => openAnchorPicker(startAnchorMeta.changeTarget)}
                              disabled={!startAnchorMeta.changeTarget}
                            >
                              {startAnchorMeta.buttonLabel}
                            </button>
                          </div>
                        </div>
                      </li>

                      {day.places.map((place, placeIndex) => {
                        const { rating, userRatingsTotal, thumbSrc } = getStopVisual(
                          place,
                          `${day.dayIndex}-${placeIndex}`
                        );
                        const isDragging =
                          draggingStop?.dayIndex === day.dayIndex && draggingStop.placeIndex === placeIndex;
                        const isDropTarget =
                          dropTarget?.dayIndex === day.dayIndex && dropTarget.placeIndex === placeIndex && !isDragging;

                        return (
                          <li
                            key={`${day.dayIndex}-${placeIndex}`}
                            className={`itinerary-stop-item itinerary-stop-item-draggable ${
                              isDragging ? "is-dragging" : ""
                            } ${isDropTarget ? "is-drop-target" : ""}`}
                            draggable
                            onDragStart={(event) => beginDrag(day.dayIndex, placeIndex, event)}
                            onDragOver={(event) => setDragOverTarget(day.dayIndex, placeIndex, event)}
                            onDrop={(event) => completeDrop(day.dayIndex, placeIndex, event)}
                            onDragEnd={finishDrag}
                          >
                          <div className="stop-rail">
                            <span className="stop-index">{placeIndex + 1}</span>
                            <span className="stop-line" />
                          </div>

                          <div className="stop-main-row">
                            <div className="stop-card stop-card-draggable">
                              <div className="stop-card-body">
                                <div className="stop-card-content">
                                  <h4 className="stop-title">{place}</h4>
                                  <p className="stop-memo">드래그해서 원하는 위치로 이동하세요</p>
                                  {renderStopMeta(rating, userRatingsTotal)}
                                </div>
                                <img
                                  className="stop-thumb"
                                  src={thumbSrc}
                                  alt={`${place} 썸네일`}
                                  loading="lazy"
                                />
                              </div>
                            </div>

                            <div className="stop-actions">
                              <button
                                type="button"
                                onClick={() => onRemoveDayPlace(day.dayIndex, placeIndex)}
                                aria-label="삭제"
                              >
                                🗑
                              </button>
                            </div>
                          </div>
                          </li>
                        );
                      })}

                      <li
                        className={`itinerary-stop-item itinerary-stop-item-anchor ${
                          isEndDropTarget ? "is-drop-target" : ""
                        }`}
                        onDragOver={(event) => setDragOverTarget(day.dayIndex, day.places.length, event)}
                        onDrop={(event) => completeDrop(day.dayIndex, day.places.length, event)}
                      >
                        <div className={`anchor-card anchor-card-${endAnchorMeta.type}`}>
                          <div className="anchor-card-icon-wrap">
                            <img className="anchor-card-icon" src={endAnchorMeta.iconSrc} alt={endAnchorMeta.iconAlt} />
                          </div>
                          <div className="anchor-card-content">
                            <p className="anchor-card-label">{endAnchorMeta.label}</p>
                            {anchors.end ? <h4 className="anchor-card-title">{anchors.end}</h4> : null}
                          </div>
                          <div className="anchor-card-actions">
                            <button
                              type="button"
                              className="anchor-change-button"
                              onClick={() => openAnchorPicker(endAnchorMeta.changeTarget)}
                              disabled={!endAnchorMeta.changeTarget}
                            >
                              {endAnchorMeta.buttonLabel}
                            </button>
                          </div>
                        </div>
                      </li>
                    </ul>

                    <div className="add-stop-row">
                      <PlaceAutocompleteInput
                        className="place-autocomplete-shell--day-stop"
                        locationBiasQuery={mapCenterQuery}
                        placeholder="장소 추가"
                        onSelectPlace={({ placeName, placeId, lat, lng }) =>
                          onAddPlaceToDay(day.dayIndex, placeName, placeId, lat, lng)
                        }
                      />
                    </div>
                  </article>
                );
              })}
              <div className="plan-add-schedule-row">
                <button type="button" className="plan-add-schedule-button" onClick={onAddDay}>
                  <span className="plan-add-schedule-button-content">
                    <span className="plan-add-schedule-icon" aria-hidden="true">
                      +
                    </span>
                    <span className="plan-add-schedule-label">일정 추가</span>
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="empty-sidebar">
              <p>아직 일정이 없습니다. 일차를 추가하거나 여행 기본 정보를 먼저 입력해 주세요.</p>
              <button type="button" className="secondary-button" onClick={onMoveToInfo}>
                여행 기본 정보로 이동
              </button>
            </div>
          )}
          </aside>
          <AirportPickerDrawer
            open={airportDrawerTarget !== null}
            target={airportDrawerTarget}
            airports={airportOptions}
            loading={isAirportLoading}
            errorMessage={airportLoadError}
            selectedAirportCode={airportDrawerTarget ? selectedAirports[airportDrawerTarget]?.code : undefined}
            mapSelectedAirport={mapSelectedAirport}
            currentAirportName={
              airportDrawerTarget === "arrival"
                ? arrivalAnchorDisplay
                : airportDrawerTarget === "departure"
                ? departureAnchorDisplay
                : ""
            }
            onClose={() => {
              setMapSelectedAirport(null);
              setAirportDrawerTarget(null);
            }}
            onFocusAirportOnMap={handleFocusAirportOnMap}
            onConfirm={(airport, options) => {
              if (!airportDrawerTarget) {
                return;
              }
              const shouldSyncBothAirports = options.syncBothAirports;
              const otherAirportTarget: AirportSelectionTarget =
                airportDrawerTarget === "arrival" ? "departure" : "arrival";
              setSelectedAirports((prev) => ({
                ...prev,
                [airportDrawerTarget]: airport,
                ...(shouldSyncBothAirports ? { [otherAirportTarget]: airport } : {})
              }));
              onApplyAirportSelection(airportDrawerTarget, airport);
              if (shouldSyncBothAirports) {
                onApplyAirportSelection(otherAirportTarget, airport);
              }
              setMapSelectedAirport(null);
              setAirportDrawerTarget(null);
            }}
          />
          <HotelPickerDrawer
            open={isHotelDrawerOpen}
            selectedHotel={selectedHotel}
            currentHotelName={hotelAnchorDisplay}
            locationBiasQuery={mapCenterQuery}
            onClose={() => {
              setPreviewHotel(selectedHotel);
              setIsHotelDrawerOpen(false);
            }}
            onFocusHotelOnMap={handleFocusHotelOnMap}
            onConfirm={(hotel) => {
              setSelectedHotel(hotel);
              setPreviewHotel(hotel);
              handleFocusHotelOnMap(hotel);
              onApplyHotelSelection(hotel);
              setIsHotelDrawerOpen(false);
            }}
          />
        </div>

        <section className="map-stage map-stage-full">
          <GooglePlanMap
            points={mapDayPoints}
            fallbackQuery={mapCenterQuery.trim() ? `일본 ${toMapSearchDestination(mapCenterQuery)}` : mapCenterQuery}
            selectedDayIndex={selectedDayNumber}
            routeFitRequestId={routeFitRequestId}
            airportDirectoryPoints={airportDirectoryPoints}
            showAirportDirectory={airportDrawerTarget !== null}
            focusedAirport={focusedAirport}
            selectedHotelPoint={selectedHotelPoint}
            focusedHotel={focusedHotel}
            onAddPlaceFromMap={handleAddPlaceFromMap}
            onSelectAirportFromMap={handleSelectAirportFromMap}
          />
        </section>
      </div>
    </main>
  );
}
