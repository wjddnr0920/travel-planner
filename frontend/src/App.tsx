import { type FormEvent, useEffect, useMemo, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";

import { createDraftPlan } from "./api";
import { type AirportOption, type AirportSelectionTarget } from "./components/AirportPickerDrawer";
import { type HotelOption } from "./components/HotelPickerDrawer";
import {
  DEFAULT_FORM,
  createEditableDays,
  createEmptyEditableDay,
  dedupe,
  parseDurationDays,
  reindexEditableDays,
  toDurationFromDayCount,
  toEditableDays
} from "./lib/plannerHelpers";
import MainPage from "./pages/MainPage";
import PlanPage from "./pages/PlanPage";
import TopNav from "./pages/TopNav";
import TripInfoPage from "./pages/TripInfoPage";
import type { DraftPlanResponse, EditableDay, PlaceRegistryItem, TripFormRequest } from "./types";

function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  const isPlanPage = location.pathname === "/plan";
  const [form, setForm] = useState<TripFormRequest>(DEFAULT_FORM);
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [result, setResult] = useState<DraftPlanResponse | null>(null);
  const [editableDays, setEditableDays] = useState<EditableDay[]>([]);
  const [manualPlaceRegistry, setManualPlaceRegistry] = useState<Record<string, PlaceRegistryItem>>({});
  const mergedPlaceRegistry = useMemo(
    () => ({ ...(result?.place_registry ?? {}), ...manualPlaceRegistry }),
    [result?.place_registry, manualPlaceRegistry]
  );

  useEffect(() => {
    if (editableDays.length === 0) {
      return;
    }
    const nextDuration = toDurationFromDayCount(editableDays.length);
    setForm((prev) => (prev.duration === nextDuration ? prev : { ...prev, duration: nextDuration }));
  }, [editableDays.length]);

  async function runPlanner(payload: TripFormRequest) {
    setIsLoading(true);
    setStatusMessage("일정 초안을 생성하고 있습니다...");

    try {
      const data = await createDraftPlan(payload);
      setResult(data);
      setEditableDays(toEditableDays(data));

      if (data.status === "failed") {
        const reason = data.errors?.[0] || "일정 생성에 실패했습니다.";
        setStatusMessage(reason);
      } else {
        setStatusMessage("초안 생성 완료. 아래에서 일정 순서를 바로 수정할 수 있습니다.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "일정 생성 요청에 실패했습니다.";
      setStatusMessage(message);
      setResult(null);
      setEditableDays([]);
    } finally {
      setIsLoading(false);
    }
  }

  async function handleGenerate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!form.destination.trim()) {
      setStatusMessage("여행지를 선택해 주세요.");
      return;
    }

    if (form.styles.length === 0) {
      setStatusMessage("여행 스타일은 최소 1개 이상 선택해 주세요.");
      return;
    }

    navigate("/plan");
    await runPlanner(form);
  }

  function startManualPlanning() {
    if (!form.destination.trim()) {
      setStatusMessage("여행지를 선택해 주세요.");
      return;
    }

    const dayCount = parseDurationDays(form.duration) ?? 1;
    setResult(null);
    setManualPlaceRegistry({});
    setEditableDays(createEditableDays(dayCount));
    setStatusMessage("직접 일정을 만들 수 있어요. 일차를 추가/삭제하고 장소를 배치해 보세요.");
    navigate("/plan");
  }

  function addDay() {
    setEditableDays((prev) => [...prev, createEmptyEditableDay(prev.length + 1)]);
  }

  function removeDay(dayIndex: number) {
    setEditableDays((prev) => {
      if (prev.length <= 1) {
        return prev;
      }
      const filtered = prev.filter((day) => day.dayIndex !== dayIndex);
      if (filtered.length === prev.length) {
        return prev;
      }
      return reindexEditableDays(filtered);
    });
  }

  function removeDayPlace(dayIndex: number, placeIndex: number) {
    setEditableDays((prev) =>
      prev.map((day) => {
        if (day.dayIndex !== dayIndex) {
          return day;
        }
        return {
          ...day,
          places: day.places.filter((_, index) => index !== placeIndex),
          placeIds: day.placeIds.filter((_, index) => index !== placeIndex)
        };
      })
    );
  }

  function reorderDayPlace(dayIndex: number, fromIndex: number, toIndex: number) {
    setEditableDays((prev) =>
      prev.map((day) => {
        if (day.dayIndex !== dayIndex) {
          return day;
        }
        if (
          fromIndex < 0 ||
          fromIndex >= day.places.length ||
          toIndex < 0 ||
          toIndex > day.places.length ||
          fromIndex === toIndex
        ) {
          return day;
        }

        const nextPlaces = day.places.slice();
        const nextPlaceIds = day.placeIds.slice();
        const [moved] = nextPlaces.splice(fromIndex, 1);
        const [movedPlaceId] = nextPlaceIds.splice(fromIndex, 1);
        if (moved === undefined || movedPlaceId === undefined) {
          return day;
        }
        nextPlaces.splice(toIndex, 0, moved);
        nextPlaceIds.splice(toIndex, 0, movedPlaceId);
        return { ...day, places: nextPlaces, placeIds: nextPlaceIds };
      })
    );
  }

  function addPlaceToDay(dayIndex: number, placeName: string, placeId: string, lat?: number, lng?: number) {
    const candidateName = placeName.trim();
    const candidatePlaceId = placeId.trim();
    if (!candidateName || !candidatePlaceId) {
      return;
    }

    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      const safeLat = Number(lat);
      const safeLng = Number(lng);
      setManualPlaceRegistry((prev) => {
        const existing = prev[candidatePlaceId];
        if (existing && existing.lat === safeLat && existing.lng === safeLng && existing.display_name === candidateName) {
          return prev;
        }
        return {
          ...prev,
          [candidatePlaceId]: {
            ...(existing ?? {}),
            place_id: candidatePlaceId,
            query: candidateName,
            display_name: candidateName,
            lat: safeLat,
            lng: safeLng,
            place_type: "attraction",
            type: "attraction"
          }
        };
      });
    }

    setEditableDays((prev) =>
      prev.map((day) => {
        if (day.dayIndex !== dayIndex) {
          return day;
        }
        if (day.placeIds.includes(candidatePlaceId)) {
          return day;
        }
        return {
          ...day,
          places: [...day.places, candidateName],
          placeIds: [...day.placeIds, candidatePlaceId]
        };
      })
    );
  }

  function applyAirportSelection(target: AirportSelectionTarget, airport: AirportOption) {
    const placeId = (airport.googlePlaceId ?? "").trim();
    const placeName = airport.nameKo.trim();
    if (!placeId || !placeName) {
      return;
    }

    setManualPlaceRegistry((prev) => {
      const existing = prev[placeId];
      const next: PlaceRegistryItem = {
        ...(existing ?? {}),
        place_id: placeId,
        query: placeName,
        display_name: placeName,
        place_type: "airport",
        type: "airport"
      };

      if (typeof airport.lat === "number" && typeof airport.lng === "number") {
        next.lat = airport.lat;
        next.lng = airport.lng;
      }
      return {
        ...prev,
        [placeId]: next
      };
    });

    setEditableDays((prev) => {
      if (prev.length === 0) {
        return prev;
      }
      const lastDayIndex = prev.reduce((max, day) => Math.max(max, day.dayIndex), 0);
      return prev.map((day) => {
        if (target === "arrival" && day.dayIndex === 1) {
          if (day.startPlaceId === placeId) {
            return day;
          }
          return {
            ...day,
            startPlaceId: placeId
          };
        }

        if (target === "departure" && day.dayIndex === lastDayIndex) {
          if (day.endPlaceId === placeId) {
            return day;
          }
          return {
            ...day,
            endPlaceId: placeId
          };
        }

        return day;
      });
    });
  }

  function applyHotelSelection(hotel: HotelOption) {
    const placeId = hotel.placeId.trim();
    const placeName = hotel.name.trim();
    if (!placeId || !placeName) {
      return;
    }

    setForm((prev) => (prev.hotel === placeName ? prev : { ...prev, hotel: placeName }));

    setManualPlaceRegistry((prev) => {
      const existing = prev[placeId];
      const next: PlaceRegistryItem = {
        ...(existing ?? {}),
        place_id: placeId,
        query: placeName,
        display_name: placeName,
        place_type: "hotel",
        type: "hotel"
      };

      if (typeof hotel.lat === "number" && typeof hotel.lng === "number") {
        next.lat = hotel.lat;
        next.lng = hotel.lng;
      }

      return {
        ...prev,
        [placeId]: next
      };
    });

    setEditableDays((prev) => {
      if (prev.length === 0) {
        return prev;
      }
      const lastDayIndex = prev.reduce((max, day) => Math.max(max, day.dayIndex), 0);
      return prev.map((day) => {
        const isFirstDay = day.dayIndex === 1;
        const isLastDay = day.dayIndex === lastDayIndex;
        const shouldReplaceStart = !isFirstDay && day.startPlaceId !== placeId;
        const shouldReplaceEnd = !isLastDay && day.endPlaceId !== placeId;

        if (!shouldReplaceStart && !shouldReplaceEnd) {
          return day;
        }

        return {
          ...day,
          startPlaceId: shouldReplaceStart ? placeId : day.startPlaceId,
          endPlaceId: shouldReplaceEnd ? placeId : day.endPlaceId
        };
      });
    });
  }

  async function rerunFromEdits() {
    if (editableDays.length === 0) {
      return;
    }

    const flattenedPlaces = dedupe(editableDays.flatMap((day) => day.places));
    const nextForm: TripFormRequest = {
      ...form,
      desired_places: flattenedPlaces
    };
    setForm(nextForm);
    await runPlanner(nextForm);
  }

  function moveToDestinationSelection() {
    navigate("/trip-info", { state: { stage: "destination" as const } });
  }

  return (
    <div className={`page ${isPlanPage ? "page--plan" : ""}`}>
      {!isPlanPage ? <TopNav isPlanPage={isPlanPage} /> : null}
      <Routes>
        <Route path="/" element={<MainPage onExplore={() => navigate("/trip-info")} />} />
        <Route
          path="/trip-info"
          element={
            <TripInfoPage
              form={form}
              isLoading={isLoading}
              onChangeForm={setForm}
              onSubmit={handleGenerate}
              statusMessage={statusMessage}
              onStartManualPlan={startManualPlanning}
            />
          }
        />
        <Route
          path="/plan"
          element={
            <PlanPage
              isLoading={isLoading}
              statusMessage={statusMessage}
              result={result}
              editableDays={editableDays}
              placeRegistry={mergedPlaceRegistry}
              mapCenterQuery={form.destination}
              onMoveToDestinationSelection={moveToDestinationSelection}
              onMoveToInfo={() => navigate("/trip-info")}
              onRerunFromEdits={rerunFromEdits}
              onAddDay={addDay}
              onRemoveDay={removeDay}
              onRemoveDayPlace={removeDayPlace}
              onReorderDayPlace={reorderDayPlace}
              onAddPlaceToDay={addPlaceToDay}
              onApplyAirportSelection={applyAirportSelection}
              onApplyHotelSelection={applyHotelSelection}
            />
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}

function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  );
}

export default App;
