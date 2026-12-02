import { useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";

import { createDraftPlan } from "./api";
import { DEFAULT_FORM, dedupe, toDurationFromDayCount } from "./lib/plannerHelpers";
import MainPage from "./pages/MainPage";
import PlanPage from "./pages/PlanPage";
import TopNav from "./pages/TopNav";
import TripInfoPage from "./pages/TripInfoPage";
import TripPlannerPage from "./pages/trip/TripPlannerPage";
import type { DraftPlanResponse, EditableDay, TripFormRequest } from "./types";

function copyForm(source: TripFormRequest): TripFormRequest {
  return {
    destination: source.destination,
    duration: source.duration,
    styles: [...source.styles],
    pace: source.pace,
    desired_places: [...source.desired_places],
    hotel: source.hotel ?? ""
  };
}

function AppShell() {
  const navigate = useNavigate();
  const location = useLocation();
  // /plan과 여행 단계 페이지는 지도를 화면 전체에 까는 레이아웃이라 위쪽 메뉴를 숨긴다
  const usesPlannerLayout = location.pathname === "/plan" || location.pathname.startsWith("/trips/");
  const [form, setForm] = useState<TripFormRequest>(DEFAULT_FORM);
  const [plannerForm, setPlannerForm] = useState<TripFormRequest>(DEFAULT_FORM);
  const [isLoading, setIsLoading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [result, setResult] = useState<DraftPlanResponse | null>(null);

  useEffect(() => {
    if (location.pathname !== "/plan") {
      setStatusMessage(null);
    }
  }, [location.pathname]);

  async function runPlanner(payload: TripFormRequest): Promise<DraftPlanResponse | null> {
    setIsLoading(true);
    setStatusMessage("일정 초안을 생성하고 있습니다...");

    try {
      const data = await createDraftPlan(payload);
      setResult(data);

      if (data.status === "failed") {
        const reason = data.errors?.[0] || "일정 생성에 실패했습니다.";
        setStatusMessage(reason);
      } else {
        setStatusMessage("초안 생성 완료. 아래에서 일정 순서를 바로 수정할 수 있습니다.");
      }
      return data;
    } catch (error) {
      const message = error instanceof Error ? error.message : "일정 생성 요청에 실패했습니다.";
      setStatusMessage(message);
      setResult(null);
      return null;
    } finally {
      setIsLoading(false);
    }
  }

  function validateFormBeforeGenerate(payload: TripFormRequest): string | null {
    if (!payload.destination.trim()) {
      return "여행지를 선택해 주세요.";
    }

    if (!payload.duration.trim()) {
      return "여행 기간을 선택해 주세요.";
    }

    if (payload.styles.length === 0) {
      return "여행 스타일을 선택해 주세요.";
    }

    if (!payload.pace.trim()) {
      return "일정 밀도를 선택해 주세요.";
    }

    return null;
  }

  function startManualPlanning() {
    if (!form.destination.trim()) {
      setStatusMessage("여행지를 선택해 주세요.");
      return;
    }

    setPlannerForm(copyForm(form));
    setResult(null);
    setStatusMessage("직접 일정을 만들 수 있어요. 일차를 추가/삭제하고 장소를 배치해 보세요.");
    navigate("/plan");
  }

  async function rerunFromEdits(editableDays: EditableDay[]) {
    const flattenedPlaces = dedupe(editableDays.flatMap((day) => day.places));
    const nextForm: TripFormRequest = {
      ...plannerForm,
      desired_places: flattenedPlaces
    };
    const validationError = validateFormBeforeGenerate(nextForm);
    if (validationError) {
      setStatusMessage(validationError);
      return null;
    }
    setPlannerForm(nextForm);
    return await runPlanner(nextForm);
  }

  function syncDurationFromDays(dayCount: number) {
    const nextDuration = toDurationFromDayCount(dayCount);
    setPlannerForm((prev) => (prev.duration === nextDuration ? prev : { ...prev, duration: nextDuration }));
  }

  function syncHotelFromPlan(hotelName: string) {
    setPlannerForm((prev) => (prev.hotel === hotelName ? prev : { ...prev, hotel: hotelName }));
  }

  function moveToDestinationSelection() {
    navigate("/trip-info", { state: { stage: "destination" as const } });
  }

  return (
    <div className={`page ${usesPlannerLayout ? "page--plan" : ""}`}>
      {!usesPlannerLayout ? <TopNav isPlanPage={usesPlannerLayout} /> : null}
      <Routes>
        <Route path="/" element={<MainPage onExplore={() => navigate("/trip-info")} />} />
        <Route
          path="/trip-info"
          element={
            <TripInfoPage
              form={form}
              onChangeForm={setForm}
              statusMessage={statusMessage}
              onStartManualPlan={startManualPlanning}
            />
          }
        />
        {/* 새 API로 만든 여행의 단계별 페이지(장소·동선·시간표). 단계가 없는 주소는 지금 단계로 옮기고, 새로고침해도 복원한다 */}
        <Route path="/trips/:tripId/:stage?" element={<TripPlannerPage />} />
        <Route
          path="/plan"
          element={
            <PlanPage
              isLoading={isLoading}
              statusMessage={statusMessage}
              result={result}
              basePlaceRegistry={result?.place_registry ?? {}}
              mapCenterQuery={plannerForm.destination}
              onMoveToDestinationSelection={moveToDestinationSelection}
              onMoveToInfo={() => navigate("/trip-info")}
              onRerunFromEdits={rerunFromEdits}
              onSyncDurationFromDays={syncDurationFromDays}
              onSyncHotelFromPlan={syncHotelFromPlan}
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
