import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowRightLeft, BedDouble, Check, Ellipsis, HeartOff, Info, Trash2 } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { saveTrip, startRoutes, startSchedule } from "../../api";
import type { AirportSelectionTarget } from "../../components/AirportPickerDrawer";
import { AiSoonBadge, useAiSoonDialog } from "../../components/AiSoon";
import GooglePlanMap from "../../components/GooglePlanMap";
import type {
  ItineraryFoodBadge,
  MapAnchorPicks,
  MapItineraryDayOption,
  MapReady,
  MapRestaurantPoint
} from "../../components/googlePlanMap/types";
import PlannerLayout from "../../components/planner/PlannerLayout";
import GuideBubble from "../../components/trip/GuideBubble";
import { AllDaysButton, DayLegend } from "../../components/trip/MapAllDaysControls";
import MapRestaurantControls from "../../components/trip/MapRestaurantControls";
import MapSearch, { showDayPlaces } from "../../components/trip/MapSearch";
import MealSeatPrompt, { type MealSeat } from "../../components/trip/MealSeatPrompt";
import PlanTour, { CARD_TOURS, type TourStep } from "../../components/trip/PlanTour";
import PopupMenu, { type PopupMenuItem } from "../../components/trip/PopupMenu";
import SavedRestaurantPool from "../../components/trip/SavedRestaurantPool";
import StopDragArea, { SortableDay, SortableStop } from "../../components/trip/StopDragArea";
import { MealControls, VisitControls } from "../../components/trip/StopControls";
import TripDatesForm from "../../components/trip/TripDatesForm";
import TripDaySection from "../../components/trip/TripDaySection";
import TripInfoStrip from "../../components/trip/TripInfoStrip";
import TripRestaurantDetail from "../../components/trip/TripRestaurantDetail";
import TripReviewBar, { ConflictReviewBar, StickyReviewBar } from "../../components/trip/TripReviewBar";
import { FailedDaysRetry } from "../../components/trip/TripRunStatus";
import TripSetupDialog, { type SetupDraft, type SetupGoal } from "../../components/trip/TripSetupDialog";
import TripTimesForm from "../../components/trip/TripTimesForm";
import {
  AnchorStop,
  CollectedStop,
  MealStop as MealStopCard,
  PlaceStop,
  dayAnchorKinds,
  type AnchorKind,
  type StopDragProps
} from "../../components/trip/TripStops";
import { timesDraft } from "../../components/trip/TripTimeFields";
import {
  AI_CREDITS_EMPTY_NOTICE,
  aiCreditsEmpty,
  failedDaysNotice,
  failedDaysUseCredit,
  useAiCredits
} from "../../lib/aiCredits";
import { AI_ENABLED } from "../../lib/aiFeatures";
import { dayColor } from "../../lib/dayColors";
import { takeFirstGuide, type CardGuideName } from "../../lib/guides";
import {
  MAX_TRIP_DAYS,
  MEAL_NEARBY_MAX_M,
  addStop,
  applyOrder,
  clearPlannedStarts,
  findMeal,
  findPlaceDay,
  isFoodVisit,
  isMeal,
  moveStopToDay,
  nearMeal,
  newFoodVisit,
  newMeal,
  newVisit,
  openMealType,
  removeDay,
  removeStop,
  removeVisit,
  replaceMealRestaurant,
  resizeDays,
  restoreExcluded,
  setActivity,
  setStay,
  stopName,
  stopPlaceId,
  swapDays,
  toMealRestaurant
} from "../../lib/itinerary";
import { isInMapArea, useMapRestaurants } from "../../lib/mapRestaurants";
import { drinkKindFromTypes, foodKindOfPlace, isLodgingPlace } from "../../lib/placeKinds";
import { hasShownPhoto } from "../../lib/placePhotos";
import { countCategories } from "../../lib/restaurantBrowse";
import { savedFoodKind } from "../../lib/savedRestaurants";
import { PLACE_LOAD_ERROR, toSelectedPlace, type AutocompletePlace } from "../../lib/selectedPlace";
import type { DraftContinuation } from "../../lib/tripDraft";
import { MEAL_LABELS, addDays, countTripDays, formatDays, formatDistance, formatTripDate } from "../../lib/tripFormat";
import { mapFallbackQuery } from "../../lib/tripMap";
import { dayInfos, toTripInput, type DayInfo, type TripPeriodEdits } from "../../lib/tripPeriod";
import type {
  ItineraryDay,
  ItineraryStop,
  MatchedRestaurant,
  MealStop,
  MealType,
  SavedRestaurant,
  SelectedPlace,
  TripDates,
  TripItinerary,
  TripMealRestaurant,
  TripProblem,
  TripTimes,
  TripWithRun,
  VisitStop
} from "../../types";
import {
  allDaysLegend,
  allDaysMapPoints,
  anchorPlace,
  isSameEdits,
  planMapPoints,
  savedEdits,
  type PlanEdits
} from "./planView";
import type { TripStagePageProps } from "./tripStagePage";
import { useAirportPlaces } from "./useAirportPlaces";
import { useEditDraft } from "./useEditDraft";
import { useOpenStops } from "./useOpenStops";
import { usePlaceAnchorPickers } from "./usePlaceAnchorPickers";
import { useRestaurantPicker, type RestaurantPickAction } from "./useRestaurantPicker";
import { useUnsavedEdits } from "./useUnsavedEdits";

// 사이드바 아래 알림을 보여 주는 시간(ms)
const NOTICE_MS = 6000;

// 사이드바 아래 알림. 일정을 바꾼 것이면 바꾸기 전 편집본(before)으로 되돌릴 수 있다.
// 넣은 곳(stopId)이 있으면 알림이 떠 있는 동안 그 카드에 "방금 넣음"을 붙인다.
// 새로 생긴 관광지·식당 카드이면 처음 한 번 보여 줄 카드 안내(guide)도 있다
type PlanNotice =
  | {
      kind: "edit";
      icon: "added" | "moved" | "removed";
      text: string;
      before: PlanEdits;
      stopId?: string;
      guide?: CardGuideName;
    }
  | { kind: "info"; text: string }
  | { kind: "unsaved"; text: string; restaurantId: string }
  | { kind: "hotelSet"; text: string; place: SelectedPlace; day: number }
  | { kind: "hotelKept"; text: string; place: SelectedPlace; stopId: string };

const NOTICE_ICONS = { added: Check, moved: ArrowRightLeft, removed: Trash2 };

// 장소 추가나 지도에서 고른 식당. 어느 끼니에 넣을지 고를 때까지 그날에 물어본다
interface PendingMeal {
  day: number;
  restaurant: TripMealRestaurant;
}

// 초안을 저장하고 창을 이어서 열 때 주소에 남기는 표시(TripPlannerPage가 옮기면서 넣는다)
export interface PlanRequest {
  openSetup?: SetupGoal;
}

// 초안(처음 저장하기 전의 직접 일정)의 일정 화면이 하는 일. 고친 것은 알려 이 탭에 남기고,
// 저장하는 버튼은 초안을 내 여행에 저장한 뒤 이어서 한다
export interface PlanDraftHandlers {
  // 처음 그릴 편집본(새로고침하기 전에 고치던 것)
  edits: PlanEdits;
  // 고칠 때마다 부른다
  onChange: (edits: PlanEdits) => void;
  // [저장]·[이 동선으로 시간표 만들기]·[AI로 동선 최적화하기]: 초안을 저장하고 이어서 한다(로그인하지 않았으면 로그인 창부터)
  onSave: (next: DraftContinuation) => void;
}

interface PlanPageProps extends TripStagePageProps {
  // 식당 둘러보기가 이 화면을 덮고 있는지
  covered: boolean;
  // 저장하지 않은 편집이 있는지 알린다. 페이지를 떠날 때 확인하는 데 쓴다
  onDirtyChange: (dirty: boolean) => void;
  // 고치는 사이 다른 탭에서 일정이 바뀌어 충돌을 알릴 때 부른다
  onEditConflict: () => void;
  // 사이드바를 맨 위로 올린다(맨 위에 연 날짜 칸을 보여 줄 때)
  onScrollToTop: () => void;
  // 초안일 때만 있다. 이때 문서는 아무것도 넣지 않은 빈 일정이라, 고친 것이 있으면 저장하지 않은 편집으로 보인다
  tripDraft?: PlanDraftHandlers;
}

// 그날 관광지들의 도시를 처음 나온 순서대로 중복 없이 모은다. 도시가 없는 곳은 건너뛴다
function dayCities({ stops }: ItineraryDay): string[] {
  return [...new Set(stops.flatMap((stop) => (!isMeal(stop) && stop.city ? [stop.city] : [])))];
}

// 그날 끼니마다 식당을 넣는 단추: 비었으면 "점심으로 넣기", 식당이 있으면 "점심 바꾸기"
function mealSeats({ stops }: ItineraryDay, { meals }: DayInfo): MealSeat[] {
  return meals.map((mealType) => ({
    mealType,
    label: findMeal(stops, mealType) ? `${MEAL_LABELS[mealType]} 바꾸기` : `${MEAL_LABELS[mealType]}으로 넣기`
  }));
}

// 식사를 옮길 수 없는 날의 이유
function blockedDayText({ day, moveOnly, meals }: DayInfo): string {
  if (moveOnly) {
    return `${day}일차는 이동만 하는 날이에요.`;
  }
  if (meals.length === 0) {
    return `${day}일차는 식사를 넣을 시간이 없어요.`;
  }
  return `${day}일차는 ${meals.map((meal) => MEAL_LABELS[meal]).join("·")} 식당이 이미 있어요.`;
}

// 입출국 시각 때문에 그날 할 수 없게 된 것(이동만 하는 날의 장소, 먹을 수 없는 끼니). 없으면 null.
// AI 최적화 전에는 고쳐야 하고, 시간표는 그대로 만든 뒤 안내한다
function dayConflict({ stops }: ItineraryDay, { day, moveOnly, meals }: DayInfo): string | null {
  if (moveOnly) {
    return stops.length > 0 ? `이동만 하는 날이라 ${day}일차 장소 ${stops.length}곳을 다른 날로 옮겨 주세요.` : null;
  }
  const extra = stops.filter(isMeal).filter((stop) => !meals.includes(stop.meal_type));
  if (extra.length === 0) {
    return null;
  }
  const names = extra.map((stop) => MEAL_LABELS[stop.meal_type]).join("·");
  return `입출국 시각 때문에 ${day}일차에는 ${names}을 먹을 수 없어요. ${names} 식당을 빼거나 다른 날로 옮겨 주세요.`;
}

// ① 일정: 일차별 장소와 점심·저녁을 순서대로 놓고 고친다. 장소를 넣고, 끌어서 옮기고, 머무는 시간을 정한 뒤 시간표를 만든다.
// 순서와 식당은 AI에게 맡길 수도 있다. 편집은 화면의 편집본에만 반영하고 [저장]이나 만들기를 누를 때 서버에 저장한다
export default function PlanPage(props: PlanPageProps) {
  const { itinerary } = props.data.trip;
  if (itinerary === null) {
    // AI 장소 계획이 끝나기 전에는 진행 상태만 보여 준다
    return (
      <PlannerLayout
        rail={props.rail()}
        sidebar={
          <>
            {props.head}
            <StickyReviewBar errors={[props.actionError]} />
          </>
        }
        map={
          <GooglePlanMap
            points={[]}
            fallbackQuery={mapFallbackQuery(props.data.trip.input.prefecture)}
            routeFitRequestId={props.mapFitRequestId}
          />
        }
      />
    );
  }
  return <PlanEditor {...props} itinerary={itinerary} />;
}

function PlanEditor({
  data,
  itinerary,
  selectedDay,
  onSelectDay,
  mapFitRequestId,
  allDays,
  onToggleAllDays,
  rail,
  head,
  actionPending,
  actionError,
  runAction,
  photoFor,
  savedRestaurants,
  savedError,
  onReloadSaved,
  savedIds,
  onToggleSaved,
  onOpenBrowse,
  covered,
  onDirtyChange,
  onEditConflict,
  onScrollToTop,
  tripDraft
}: PlanPageProps & { itinerary: TripItinerary }) {
  const { trip } = data;
  const { prefecture } = trip.input;
  const navigate = useNavigate();
  const location = useLocation();
  const credits = useAiCredits();
  const { aiSoonDialog, openAiSoonDialog } = useAiSoonDialog();
  // 저장된 일정·여행 기간과 편집본. 고치는 사이 다른 탭에서 여행이 바뀌면 conflict(저장 대신 알림)
  const saved = useMemo(() => savedEdits(itinerary, trip.input), [itinerary, trip.input]);
  const {
    draft: edits,
    setDraft: setEdits,
    conflict,
    ownSave
  } = useEditDraft(saved, isSameEdits, onEditConflict, tripDraft?.edits ?? null);
  const { itinerary: draft, period } = edits;
  // 여행 정보를 펼쳤는지와, 그 안에 펼친 칸(날짜·시각)
  const [infoOpen, setInfoOpen] = useState(false);
  const [infoForm, setInfoForm] = useState<"dates" | "times" | null>(null);
  // [+ 장소 추가]를 누른 일차(누를 때마다 새 값이라 지도 검색을 처음부터 다시 한다), 끼니를 묻고 있는 식당
  const [addingDay, setAddingDay] = useState<{ day: number } | null>(null);
  const [pendingMeal, setPendingMeal] = useState<PendingMeal | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [notice, setNotice] = useState<PlanNotice | null>(null);
  // 띄운 단계별 안내와 지금 몇 번째 단계인지: 처음 들어왔을 때의 안내([도움말]을 누르면 다시 연다)나, 처음 넣은 카드(stopId)의 안내
  const [tour, setTour] = useState<{ name: "tour" | CardGuideName; index: number; stopId?: string } | null>(null);
  // 끌어서 옮긴다는 말풍선을 붙인 카드의 ID
  const [dragGuideId, setDragGuideId] = useState<string | null>(null);
  // AI 동선·시간표를 만들기 전의 창. 넣고 있는 값은 창을 닫았다 열어도(날짜·숙소를 고치러 갔다 와도) 남긴다
  const [setupGoal, setSetupGoal] = useState<SetupGoal | null>(null);
  const [setupDraft, setSetupDraft] = useState<SetupDraft>(() => ({ times: timesDraft(period.times), pace: period.pace }));
  // [이 날만 최적화]로 시작한 실행과 그날. 끝나면 사이드바를 그날로 다시 내린다
  const [dayRun, setDayRun] = useState<{ runId: string; day: number } | null>(null);

  // 초안에서 만들기를 눌러 저장했으면(주소에 표시) 창을 이어서 연다. 새로고침해도 다시 열리지 않게 표시는 지운다
  useEffect(() => {
    const request = (location.state as PlanRequest | null)?.openSetup;
    if (request) {
      setSetupGoal(request);
      navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
    }
  }, [location, navigate]);

  // 초안이면 고칠 때마다 알린다(이 탭에 남긴다)
  const onDraftChange = tripDraft?.onChange;
  useEffect(() => {
    onDraftChange?.(edits);
  }, [edits, onDraftChange]);

  // 단계별 안내를 보는 동안에는 알림을 지우지 않고, 안내를 닫은 뒤부터 센다
  const touring = tour !== null;
  useEffect(() => {
    if (!notice || touring) {
      return;
    }
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice, touring]);

  const lastDay = draft.days.length;
  const dirty = !isSameEdits(edits, saved);
  // 실행 중에는 고칠 수 없다(서버도 실행 중인 여행의 저장을 거절한다)
  const canEdit = data.status !== "running";
  const locked = !canEdit || actionPending;
  const infos = useMemo(() => dayInfos(period, lastDay), [period, lastDay]);
  const openDays = infos.filter((info) => !info.moveOnly);
  // 지도에서 고른 곳을 바로 담을 날. 날짜·시각을 바꿔 그날이 없어지거나 이동만 하는 날이 되면 그만둔다
  const searchDay = openDays.some(({ day }) => day === addingDay?.day) ? addingDay : null;
  // 지도(장소 카드와 검색 결과)에서 담을 수 있는 날
  const mapDayOptions: MapItineraryDayOption[] = searchDay
    ? [{ dayIndex: searchDay.day, label: `${searchDay.day}일차에 담기`, direct: true }]
    : openDays.map(({ day }) => ({ dayIndex: day, label: `${day}일차` }));
  // 다른 곳에서 일차를 줄였으면 고른 날이 여행보다 뒤일 수 있어 마지막 날로 보여 준다
  const mapDay = Math.min(selectedDay, lastDay);
  const mapPoints = useMemo(
    () => (allDays ? allDaysMapPoints(draft) : planMapPoints(draft, mapDay)),
    [allDays, draft, mapDay]
  );
  // 전체 일정 보기의 범례와 일차 머리 점에 넣을 날(장소가 있는 날)
  const legendDays = allDays ? allDaysLegend(mapPoints) : [];
  const requestIds = new Map((draft.ai_notes?.requested_places ?? []).map((item) => [item.place_id, item.request_id]));
  // 요청 장소를 다시 넣었으면 넣지 못한 요청 장소에서 뺀다
  const includedRequestIds = new Set(
    draft.days.flatMap((day) => day.stops.flatMap((stop) => (!isMeal(stop) && stop.request_id ? [stop.request_id] : [])))
  );
  const exclusions = (draft.ai_notes?.requested_place_exclusions ?? []).filter(
    (exclusion) => !includedRequestIds.has(exclusion.request_id)
  );

  useUnsavedEdits(dirty, onDirtyChange);

  // 편집본을 고친다. 다른 편집을 하면 되돌리기 알림은 닫는다(되돌리면 그 편집까지 사라지므로)
  function updateEdits(next: PlanEdits) {
    setEdits(next);
    setEditError(null);
    setNotice(null);
  }

  function updateItinerary(next: TripItinerary) {
    updateEdits({ ...edits, itinerary: next });
  }

  // 일정을 고치고 잠깐 되돌릴 수 있게 알린다
  function editWithNotice(
    next: TripItinerary,
    icon: "added" | "moved" | "removed",
    text: string,
    stopId?: string,
    guide?: CardGuideName
  ) {
    updateItinerary(next);
    setNotice({ kind: "edit", icon, text, before: edits, stopId, guide });
  }

  // 찜한 식당에서 하트를 누르면 찜을 풀고(줄에서 빠진다), 잠깐 되돌릴 수 있게 알린다.
  // 찜을 풀지 못하면 카드가 돌아오고 이유가 나오므로 알림을 닫는다
  function unsaveRestaurant({ restaurant_id: restaurantId, name }: SavedRestaurant) {
    setNotice({ kind: "unsaved", text: `찜을 풀었어요: ${name}`, restaurantId });
    void onToggleSaved(restaurantId).then((ok) => {
      if (!ok) {
        setNotice((current) => (current?.kind === "unsaved" && current.restaurantId === restaurantId ? null : current));
      }
    });
  }

  // 알림 오른쪽 버튼의 글과 할 일. 알리기만 하는 것은 없다
  function noticeAction(current: PlanNotice): { label: string; run: () => void } | null {
    switch (current.kind) {
      case "edit":
        return { label: "되돌리기", run: () => updateEdits(current.before) };
      case "info":
        return null;
      case "unsaved":
        return {
          label: "되돌리기",
          run: () => {
            setNotice(null);
            void onToggleSaved(current.restaurantId);
          }
        };
      // 숙소로 정한 호텔을 들를 곳으로 옮긴다. 그사이 숙소를 바꿨으면 그 숙소는 그대로 둔다
      case "hotelSet":
        return {
          label: "관광지로 넣기",
          run: () => {
            const cleared = draft.hotel?.place_id === current.place.place_id ? { ...draft, hotel: null } : draft;
            updateItinerary(addStop(cleared, current.day, newVisit(current.place, "attraction", null)));
          }
        };
      case "hotelKept":
        return {
          label: "숙소로 바꾸기",
          run: () => {
            const day = findPlaceDay(draft, current.place.place_id);
            updateItinerary({ ...(day === null ? draft : removeStop(draft, day, current.stopId)), hotel: current.place });
          }
        };
    }
  }

  const pickers = usePlaceAnchorPickers({
    prefecture,
    hotel: draft.hotel,
    arrivalAirport: draft.arrival_airport,
    departureAirport: draft.departure_airport,
    hotelArea: draft.ai_notes?.hotel_area ?? null,
    onChange: (change) => updateItinerary({ ...draft, ...change }),
    onError: setEditError,
    // 고르기 창을 열면 전체 일정 보기를 끄고 고른 날 보기로 돌아간다(지도는 창이 맞춘다)
    onOpen: () => onSelectDay(selectedDay, false)
  });
  const airports = useAirportPlaces();
  const restaurantPicker = useRestaurantPicker(savedIds);
  const openStops = useOpenStops(selectedDay, onSelectDay, allDays);
  // 지도의 식당 보기: 켠 범위와 고른 종류(저장하지 않는다), 지도에서 눌러 사이드바에 정보를 연 식당
  const [overlayScopes, setOverlayScopes] = useState<string[]>([]);
  const [overlayCategories, setOverlayCategories] = useState<string[]>([]);
  const [overlayRestaurantId, setOverlayRestaurantId] = useState<string | null>(null);
  // 다 만들어진 지도(지도 검색이 쓴다)
  const [mapReady, setMapReady] = useState<MapReady | null>(null);
  // 지금 지도에 보이는 곳(왼쪽 사이드바에 가린 곳은 뺌)과, 식당 보기를 켤 때 기억한 그 범위. 켠 동안은 이 범위 안 식당만 보인다
  const mapViewRef = useRef<google.maps.LatLngBoundsLiteral | null>(null);
  const [overlayArea, setOverlayArea] = useState<google.maps.LatLngBoundsLiteral | null>(null);
  const mapRestaurants = useMapRestaurants(overlayScopes.length > 0);
  // 식당 정보를 열기 전 일정을 보던 사이드바 스크롤 위치와, 사이드바를 찾는 자리(일정 묶음이나 식당 정보)
  const itineraryScrollRef = useRef(0);
  const sidebarAnchorRef = useRef<HTMLDivElement>(null);
  const shownOverlayIdRef = useRef(overlayRestaurantId);
  // 지도 검색에서 담을 때마다 늘린다
  const [searchAddCount, setSearchAddCount] = useState(0);
  // 식당 고르기 창을 연 동안은 창의 후보와 섞이지 않게 식당 보기를 숨긴다
  const overlayShown = overlayScopes.length > 0 && !restaurantPicker.isOpen;
  const overlayInScopes = useMemo(
    () =>
      mapRestaurants.load.status === "loaded" && overlayArea
        ? mapRestaurants.load.data.filter(
            (restaurant) => overlayScopes.includes(restaurant.scope) && isInMapArea(overlayArea, restaurant)
          )
        : [],
    [mapRestaurants.load, overlayScopes, overlayArea]
  );
  const overlayCategoryChoices = useMemo(
    () => countCategories(overlayInScopes).map(({ category }) => ({ category })),
    [overlayInScopes]
  );
  // 이미 일정에 넣은 식당(음식점 ID). 일정을 고칠 때마다 식당 마커를 다시 찍지 않게 넣은 식당이 바뀔 때만 새로 만든다
  const usedRestaurantKey = draft.days
    .flatMap(({ stops }) =>
      stops.flatMap((stop) => {
        const restaurantId = isMeal(stop) ? stop.restaurant?.restaurant_id : stop.restaurant_id;
        return restaurantId ? [restaurantId] : [];
      })
    )
    .sort()
    .join();
  // 지도에 겹쳐 찍는 식당. 이미 일정에 넣은 식당은 일정 핀으로 보이니 뺀다
  const overlayPoints = useMemo<MapRestaurantPoint[]>(() => {
    if (restaurantPicker.isOpen) {
      return [];
    }
    const used = new Set(usedRestaurantKey.split(","));
    return overlayInScopes
      .filter(
        (restaurant) =>
          (overlayCategories.length === 0 || overlayCategories.includes(restaurant.category)) &&
          !used.has(restaurant.restaurant_id)
      )
      .map(({ restaurant_id, name, latitude, longitude, category }) => ({
        id: restaurant_id,
        name,
        lat: latitude,
        lng: longitude,
        category
      }));
  }, [restaurantPicker.isOpen, overlayInScopes, usedRestaurantKey, overlayCategories]);
  // 식당 보기를 켜면 그날 일정의 식당(점심·저녁, 카페·바)에 표시를 붙여 겹쳐 찍은 식당과 구분한다.
  // 전체 일정 보기에서는 붙이지 않는다(날 색 테두리와 회색 테두리로 구분된다)
  const foodBadges = useMemo<ItineraryFoodBadge[]>(
    () =>
      overlayShown && !allDays
        ? draft.days[mapDay - 1].stops.flatMap((stop) => {
            if (isMeal(stop)) {
              return stop.restaurant
                ? [{ label: MEAL_LABELS[stop.meal_type], lat: stop.restaurant.latitude, lng: stop.restaurant.longitude }]
                : [];
            }
            return isFoodVisit(stop)
              ? [{ label: stop.kind === "cafe" ? "카페" : "바", lat: stop.latitude, lng: stop.longitude }]
              : [];
          })
        : [],
    [overlayShown, allDays, draft, mapDay]
  );

  // 처음 한 번 띄우는 안내. 지도가 뜨고, 고칠 수 있는 일정이 창이나 식당 정보에 가리지 않았을 때 처음 안내를 띄운다.
  // 그 뒤로 관광지나 식당을 처음 넣으면 그 카드의 안내를 띄우고, 하루에 두 곳 이상 담으면 그날 맨 위 카드에
  // 끌어서 옮긴다는 말풍선을 붙인다
  const planShown =
    mapReady !== null &&
    !locked &&
    !covered &&
    setupGoal === null &&
    overlayRestaurantId === null &&
    !pickers.isOpen &&
    !restaurantPicker.isOpen;
  const lastEdit = notice?.kind === "edit" ? notice : null;
  const firstMovableId = draft.days.find(({ stops }) => stops.length > 1)?.stops[0].id;
  useEffect(() => {
    if (!planShown || touring) {
      return;
    }
    if (takeFirstGuide("tour")) {
      setTour({ name: "tour", index: 0 });
    } else if (lastEdit?.guide && takeFirstGuide(lastEdit.guide)) {
      setTour({ name: lastEdit.guide, index: 0, stopId: lastEdit.stopId });
    } else if (firstMovableId !== undefined && takeFirstGuide("drag")) {
      setDragGuideId(firstMovableId);
    }
  }, [planShown, touring, lastEdit, firstMovableId]);

  // 식당 정보는 사이드바 맨 위부터 보여 주고, 일정으로 돌아오면 보던 위치로 되돌린다
  useLayoutEffect(() => {
    if (shownOverlayIdRef.current === overlayRestaurantId) {
      return;
    }
    shownOverlayIdRef.current = overlayRestaurantId;
    sidebarAnchorRef.current!.closest(".plan-sidebar")!.scrollTop =
      overlayRestaurantId === null ? itineraryScrollRef.current : 0;
  }, [overlayRestaurantId]);

  // 지도 검색에서 담으면 넣은 카드(식당이면 끼니를 묻는 칸)가 사이드바 가운데에 오게 옮긴다. 숙소로 정했으면 넣은 카드가 없다
  useEffect(() => {
    if (searchAddCount > 0) {
      const sidebar = sidebarAnchorRef.current!.closest(".plan-sidebar")!;
      sidebar.querySelector(".trip-seat-prompt, .is-new")?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [searchAddCount]);

  // 지도에서 식당을 누르면 사이드바에 그 식당 정보를 연다. 일정에서 열 때만 보던 위치를 기억한다(정보를 연 채 다른 식당을 누를 수 있다)
  function openOverlayRestaurant(restaurantId: string) {
    if (overlayRestaurantId === null) {
      itineraryScrollRef.current = sidebarAnchorRef.current!.closest(".plan-sidebar")!.scrollTop;
    }
    setOverlayRestaurantId(restaurantId);
  }

  // 켠 범위가 바뀌면 고른 종류는 처음(전체)으로 되돌린다. 식당 보기를 켤 때 지금 보이는 곳을 기억하고, 모두 끄면 잊는다
  function changeOverlayScopes(scopes: string[]) {
    if (overlayScopes.length === 0) {
      setOverlayArea(mapViewRef.current);
    } else if (scopes.length === 0) {
      setOverlayArea(null);
    }
    setOverlayScopes(scopes);
    setOverlayCategories([]);
  }

  // 지도 검색에서 담기 전에 본다. 이름을 알기 전이라 어디에 있는지만 알린다
  function placedReason(placeId: string): string | null {
    const day = findPlaceDay(draft, placeId);
    if (day !== null) {
      return `이미 ${day}일차에 있어요.`;
    }
    return draft.hotel?.place_id === placeId ? "이미 숙소로 정한 곳이에요." : null;
  }

  // 이미 여행에 있는 장소면 그 이유. 숙소도 본다
  function duplicateReason(placeId: string, name: string): string | null {
    const day = findPlaceDay(draft, placeId);
    if (day !== null) {
      return `이미 ${day}일차에 있는 장소예요: ${name}`;
    }
    return draft.hotel?.place_id === placeId ? `이미 숙소로 정한 곳이에요: ${name}` : null;
  }

  // 식당을 그날 끼니에 넣거나 바꾼다. 빈 끼니면 afterId 칸 바로 뒤(없으면 그날 맨 뒤)에 넣고, 식당이 있으면 자리는 두고 식당만 바꾼다
  function putMeal(day: number, mealType: MealType, restaurant: TripMealRestaurant, afterId: string | null) {
    const label = `${day}일차 ${MEAL_LABELS[mealType]}`;
    const current = findMeal(draft.days[day - 1].stops, mealType);
    if (current) {
      editWithNotice(
        replaceMealRestaurant(draft, day, mealType, restaurant),
        "added",
        `${label}을 바꿨어요: ${restaurant.name}`,
        current.id
      );
    } else {
      const meal = newMeal(mealType, restaurant);
      editWithNotice(
        addStop(draft, day, meal, afterId),
        "added",
        `${label}으로 넣었어요: ${restaurant.name}`,
        meal.id,
        "mealCard"
      );
    }
    onSelectDay(day, false);
  }

  // 들를 곳(관광지·카페·바)을 넣는다. afterId가 없으면 그날 맨 뒤다
  function putVisit(day: number, visit: VisitStop, afterId: string | null) {
    const place = afterId === null ? `${day}일차 맨 뒤에` : `${day}일차에`;
    editWithNotice(
      addStop(draft, day, visit, afterId),
      "added",
      `${place} 넣었어요: ${visit.place_name}`,
      visit.id,
      visit.kind === "attraction" ? "placeCard" : undefined
    );
  }

  // 찜한 식당을 넣을 자리: 식당은 날마다 끼니를, 카페·바는 날을 고른다
  function savedChoices(restaurant: SavedRestaurant): PopupMenuItem[][] {
    const kind = savedFoodKind(restaurant);
    const place: TripMealRestaurant = restaurant;
    if (kind !== "restaurant") {
      return [
        openDays.map(({ day }) => ({
          label: `${day}일차에 넣기`,
          onSelect: () => {
            putVisit(day, newFoodVisit(place, kind), null);
            onSelectDay(day);
          }
        }))
      ];
    }
    return openDays
      .filter((info) => info.meals.length > 0)
      .map((info) =>
        mealSeats(draft.days[info.day - 1], info).map(({ mealType, label }) => ({
          label: `${info.day}일차 ${label}`,
          onSelect: () => {
            putMeal(info.day, mealType, place, null);
            onSelectDay(info.day);
          }
        }))
      );
  }

  // 지도에서 연 식당 정보의 [일차에 넣기]: 찜한 식당과 같은 자리이고, 넣으면 일정으로 돌아가 넣은 칸을 보여 준다
  function overlayChoices(restaurant: SavedRestaurant): PopupMenuItem[][] {
    return savedChoices(restaurant).map((group) =>
      group.map((item) => ({
        ...item,
        onSelect: () => {
          setOverlayRestaurantId(null);
          item.onSelect();
        }
      }))
    );
  }

  // 관광지 주변 식당·카페 창을 연다. 식당은 그날 끼니로, 카페·바는 들를 곳으로 그 관광지 바로 뒤에 넣는다
  function openNearbyPicker(info: DayInfo, stop: VisitStop, target: "restaurant" | "cafe") {
    const { day } = info;
    const { stops } = draft.days[day - 1];
    // 그날 보기로 바꾸고(다른 날이면 날도, 전체 일정 보기면 끄고) 지도는 찾는 반경에 맞춘다
    onSelectDay(day, false);
    setAddingDay(null);
    const once = (pick: (restaurant: TripMealRestaurant) => void) => (restaurant: TripMealRestaurant) => {
      const reason = duplicateReason(restaurant.google_place_id, restaurant.name);
      if (reason === null) {
        pick(restaurant);
      }
      return reason;
    };
    const visitAction = (kind: "cafe" | "bar"): RestaurantPickAction => ({
      label: kind === "cafe" ? "이 카페 넣기" : "이 바 넣기",
      onPick: once((restaurant) => putVisit(day, newFoodVisit(restaurant, kind), stop.id))
    });
    const mealActions = mealSeats(draft.days[day - 1], info).map(({ mealType, label }): RestaurantPickAction => ({
      label,
      onPick: once((restaurant) => putMeal(day, mealType, restaurant, stop.id))
    }));
    const mealNames = info.meals.flatMap((mealType) => {
      const meal = findMeal(stops, mealType);
      return meal ? [`${MEAL_LABELS[mealType]} ${stopName(meal)}`] : [];
    });
    const cafe = target === "cafe";
    restaurantPicker.open({
      group: target,
      title: `${day}일차 주변 ${cafe ? "카페" : "식당"}`,
      near: stop.place_name,
      note: cafe ? (
        <>고른 카페는 {stop.place_name} 다음에 들어가요</>
      ) : mealNames.length > 0 ? (
        <>
          지금 <strong>{mealNames.join(" · ")}</strong>
        </>
      ) : (
        <>고른 식당은 {stop.place_name} 다음에 들어가요</>
      ),
      actionsFor: (restaurant) =>
        restaurant.category === "바" ? [visitAction("bar")] : cafe ? [visitAction("cafe")] : mealActions,
      mapActions: cafe
        ? [
            {
              label: "카페로 넣기",
              onPick: (restaurant, mapTypes) => visitAction(drinkKindFromTypes(mapTypes ?? [])).onPick(restaurant, null)
            }
          ]
        : mealActions,
      center: { latitude: stop.latitude, longitude: stop.longitude },
      travelDate: info.travelDate,
      meal: null,
      currentRestaurant: null,
      usedBy: usedPlaces(null)
    });
  }

  // 여행에 이미 넣은 곳(Google 장소 ID → "1일차 점심", "2일차")
  function usedPlaces(exceptId: string | null): Map<string, string> {
    return new Map(
      draft.days.flatMap((day) =>
        day.stops.flatMap((stop) => {
          const placeId = stopPlaceId(stop);
          if (placeId === null || stop.id === exceptId) {
            return [];
          }
          return [[placeId, isMeal(stop) ? `${day.day}일차 ${MEAL_LABELS[stop.meal_type]}` : `${day.day}일차`] as const];
        })
      )
    );
  }

  // 점심·저녁의 식당 바꾸기 창을 연다. 식사 자리에서 가까운 장소 주변에서 찾는다
  function openMealPicker(info: DayInfo, meal: MealStop, near: ReturnType<typeof nearMeal>) {
    const { day } = info;
    // 그날 보기로 바꾸고(다른 날이면 날도, 전체 일정 보기면 끄고) 지도는 찾는 반경에 맞춘다
    onSelectDay(day, false);
    setAddingDay(null);
    const label = MEAL_LABELS[meal.meal_type];
    // 시각이 정해지지 않은 식사는 흔한 식사 시각으로 그때 여는 식당인지 본다
    const start = meal.planned_start ?? (meal.meal_type === "lunch" ? "12:00" : "18:00");
    const action: RestaurantPickAction = {
      label: `${label} 식당으로 고르기`,
      onPick: (restaurant) => {
        putMeal(day, meal.meal_type, restaurant, null);
        return null;
      }
    };
    const center = near ?? meal.restaurant!;
    restaurantPicker.open({
      group: "meal",
      title: `${day}일차 ${label} 식당 고르기`,
      near: near?.name ?? meal.restaurant!.name,
      note: (
        <>
          지금 식당 <strong>{meal.restaurant?.name ?? "없음"}</strong>
        </>
      ),
      actionsFor: () => [action],
      mapActions: [action],
      center: { latitude: center.latitude, longitude: center.longitude },
      travelDate: info.travelDate,
      meal: info.travelDate === null ? null : { start, minutes: meal.stay.minutes },
      currentRestaurant: meal.restaurant,
      usedBy: usedPlaces(meal.id)
    });
  }

  // 식당을 그날 어느 끼니에 넣을지 묻는다. 식사할 수 없는 날이면 이유를 알린다
  function askMealSeat(day: number, restaurant: TripMealRestaurant) {
    const info = infos[day - 1];
    if (info.meals.length === 0) {
      setEditError(blockedDayText(info));
      return;
    }
    setPendingMeal({ day, restaurant });
  }

  // 검색하거나 지도에서 고른 장소를 넣는다. 이미 여행에 있는 장소(숙소 포함)는 넣지 않는다.
  // 관광지·카페·바는 그날 맨 뒤에 넣고, 식당은 어느 끼니에 넣을지 묻는다. 호텔은 숙소로 정하는 버튼을 따로 보여 줬으면(asVisit) 들를 곳으로
  // 넣는다. 호텔인지 몰라 담는 버튼만 보여 줬으면 숙소가 비어 있을 때는 숙소로 정하고, 숙소가 있으면 들를 곳으로 넣어 알린다.
  // 지도는 그날 장소에 맞춘다(fitMap이 false면 그대로 둔다)
  function addSelectedPlace(day: number, selection: AutocompletePlace, asVisit: boolean, fitMap = true) {
    const selected = toSelectedPlace(selection);
    if (!selected) {
      setEditError(PLACE_LOAD_ERROR);
      return;
    }
    const reason = duplicateReason(selected.place_id, selected.place_name);
    if (reason !== null) {
      setEditError(reason);
      return;
    }
    onSelectDay(day, fitMap);
    const foodKind = foodKindOfPlace(selection.primaryType, selection.types ?? []);
    if (foodKind === "restaurant") {
      askMealSeat(day, toMealRestaurant(selected));
      return;
    }
    const visit = newVisit(selected, foodKind ?? "attraction", requestIds.get(selected.place_id) ?? null);
    if (!asVisit && foodKind === null && isLodgingPlace(selection.primaryType, selection.types ?? [])) {
      if (draft.hotel === null) {
        updateItinerary({ ...draft, hotel: selected });
        setNotice({ kind: "hotelSet", text: `호텔이라 숙소로 정했어요: ${selected.place_name}`, place: selected, day });
      } else {
        updateItinerary(addStop(draft, day, visit));
        setNotice({
          kind: "hotelKept",
          text: `숙소가 이미 있어 관광지로 넣었어요: ${selected.place_name}`,
          place: selected,
          stopId: visit.id
        });
      }
      return;
    }
    putVisit(day, visit, null);
  }

  // [+ 장소 추가]: 지도 검색창에서 찾은 곳을 이 날에 바로 담게 한다. 검색은 보이는 지도 안에서 하므로 지도를 이 날 관광지에 맞춘다.
  // 숙소와 식당은 관광지와 다른 도시에 있을 수 있어 넣지 않고, 관광지가 없으면 식당에 맞춘다. 둘 다 없는 날이면 보던 지도를 그대로 둔다
  function startAddPlace(day: number) {
    onSelectDay(day, false);
    setAddingDay({ day });
    const { stops } = draft.days[day - 1];
    const visits = stops.filter((stop) => !isMeal(stop));
    const places = visits.length > 0 ? visits : stops.flatMap((stop) => (isMeal(stop) ? (stop.restaurant ?? []) : []));
    if (mapReady && places.length > 0) {
      showDayPlaces(mapReady.map, places.map(({ latitude, longitude }) => ({ lat: latitude, lng: longitude })));
    }
  }

  // 지도 검색에서 담으면 지도와 결과 목록은 그대로 두고, 왼쪽은 일정으로 돌아와 넣은 곳이 보이게 옮긴다
  function showAddedStop() {
    setOverlayRestaurantId(null);
    setSearchAddCount((count) => count + 1);
  }

  function addFromSearch(day: number, place: AutocompletePlace, asVisit: boolean) {
    showAddedStop();
    addSelectedPlace(day, place, asVisit, false);
  }

  // 지도에서 고른 호텔을 숙소로 정하거나 바꾼다. 들를 곳으로 담아 둔 곳이면 거기서는 뺀다
  function pickHotel(selection: AutocompletePlace) {
    const hotel = toSelectedPlace(selection);
    if (!hotel) {
      setEditError(PLACE_LOAD_ERROR);
      return;
    }
    pickers.close();
    setOverlayRestaurantId(null);
    editWithNotice(
      { ...removeVisit(draft, hotel.place_id), hotel },
      "added",
      `${draft.hotel === null ? "숙소로 정했어요" : "숙소를 바꿨어요"}: ${hotel.place_name}`
    );
  }

  // 지도에서 고른 공항을 입국·출국 공항으로 정한다. 들를 곳으로 담아 둔 곳이면 거기서는 뺀다
  function pickAirport(airport: SelectedPlace, targets: AirportSelectionTarget[]) {
    const names = targets.map((target) => (target === "arrival" ? "입국" : "출국")).join("·");
    pickers.close();
    setOverlayRestaurantId(null);
    editWithNotice(
      {
        ...removeVisit(draft, airport.place_id),
        ...(targets.includes("arrival") ? { arrival_airport: airport } : {}),
        ...(targets.includes("departure") ? { departure_airport: airport } : {})
      },
      "added",
      `${names} 공항으로 정했어요: ${airport.place_name}`
    );
  }

  // 지도 검색에서 담은 우리 식당은 DB 정보로 넣는다. 식당은 어느 끼니에 넣을지 묻고, 카페·바는 그날 맨 뒤에 넣는다
  function addRestaurantFromSearch(day: number, restaurant: MatchedRestaurant) {
    showAddedStop();
    onSelectDay(day, false);
    const kind = savedFoodKind(restaurant);
    if (kind === "restaurant") {
      askMealSeat(day, restaurant);
    } else {
      putVisit(day, newFoodVisit(restaurant, kind), null);
    }
  }

  // 카드의 ⋯에서 옮길 수 있는 다른 날. 식사는 끼니가 빈 날만 나온다
  function moveChoices(day: number, stop: ItineraryStop): PopupMenuItem[] {
    return openDays.flatMap((info) => {
      if (info.day === day) {
        return [];
      }
      const mealType = isMeal(stop) ? openMealType(draft.days[info.day - 1].stops, info.meals, stop.meal_type) : null;
      if (isMeal(stop) && mealType === null) {
        return [];
      }
      const target = mealType === null ? `${info.day}일차` : `${info.day}일차 ${MEAL_LABELS[mealType]}`;
      return [
        {
          label: mealType === null ? `${target}로 옮기기` : `${target}으로 옮기기`,
          onSelect: () =>
            editWithNotice(
              moveStopToDay(draft, day, stop, info.day, mealType),
              "moved",
              mealType === null ? `${target}로 옮겼어요: ${stopName(stop)}` : `${target}으로 옮겼어요: ${stopName(stop)}`
            )
        }
      ];
    });
  }

  // 일차를 줄여 고른 날이 여행보다 뒤가 되면 마지막 날을 고른다
  function keepSelectedDayWithin(dayCount: number) {
    if (selectedDay > dayCount) {
      onSelectDay(dayCount);
    }
  }

  // 날짜를 바꾸면 시간표가 지워진다고 묻는다. 시간표가 없으면 묻지 않는다
  const scheduleLossNotice = trip.schedule ? "날짜를 바꾸면 시간표가 지워져요. 장소와 순서는 그대로 남아요." : undefined;

  // 정한 날짜의 기간만큼 일차를 맞춘다. 지워지는 뒷날에 장소가 있으면 함께 지울지 묻는다
  function applyDates(next: TripDates) {
    const dayCount = countTripDays(next.entry_date, next.departure_date);
    const removedDays = draft.days.slice(dayCount).filter((day) => day.stops.length > 0);
    const removedCount = removedDays.reduce((count, day) => count + day.stops.length, 0);
    if (
      removedCount > 0 &&
      !window.confirm(`${formatDays(removedDays.map((day) => day.day))} 장소 ${removedCount}곳이 함께 지워져요. 날짜를 바꿀까요?`)
    ) {
      return;
    }
    updateEdits({ itinerary: clearPlannedStarts(resizeDays(draft, dayCount)), period: { ...period, dates: next } });
    setInfoForm(null);
    keepSelectedDayWithin(dayCount);
  }

  function applyTimes(next: TripTimes) {
    updateEdits({ itinerary: clearPlannedStarts(draft), period: { ...period, times: next } });
    setSetupDraft((current) => ({ ...current, times: next }));
    setInfoForm(null);
  }

  // 일차를 하나 더하거나 뺄 때 함께 바뀌는 여행 날짜. 날짜를 정했으면 출국일을 하루 옮긴다
  function shiftDeparture(days: 1 | -1): TripPeriodEdits {
    const { dates } = period;
    return { ...period, dates: dates && { ...dates, departure_date: addDays(dates.departure_date, days) } };
  }

  // 맨 뒤에 빈 날을 더한다
  function addDay() {
    if (scheduleLossNotice && !window.confirm(`${scheduleLossNotice} 일차를 더할까요?`)) {
      return;
    }
    updateEdits({ itinerary: resizeDays(draft, lastDay + 1), period: shiftDeparture(1) });
  }

  // 그날과 그날 장소를 지우고 뒷날들을 하루씩 당긴다
  function deleteDay(day: number) {
    const stopCount = draft.days[day - 1].stops.length;
    const question = stopCount > 0 ? `${day}일차와 그날 장소 ${stopCount}곳을 지울까요?` : `${day}일차를 지울까요?`;
    if (
      (stopCount > 0 || scheduleLossNotice) &&
      !window.confirm(scheduleLossNotice ? `${scheduleLossNotice} ${question}` : question)
    ) {
      return;
    }
    updateEdits({ itinerary: clearPlannedStarts(removeDay(draft, day)), period: shiftDeparture(-1) });
    keepSelectedDayWithin(lastDay - 1);
    setAddingDay(null);
  }

  // 일차의 ⋯: 옆 날과 바꾸기, 일차 삭제. 첫날·마지막 날은 입출국 공항 때문에 순서를 바꾸지 않아,
  // 중간 일차가 둘 이상인 4일 이상 여행에서만 바꾼다. 하루는 남긴다
  function dayChoices(day: number): PopupMenuItem[][] {
    const middle = (target: number) => target > 1 && target < lastDay;
    const swaps = middle(day)
      ? [day - 1, day + 1].filter(middle).map((target) => ({
          label: `${target}일차와 바꾸기`,
          onSelect: () => {
            updateItinerary(swapDays(draft, day, target));
            setAddingDay(null);
          }
        }))
      : [];
    const removal = lastDay > 1 ? [{ label: "일차 삭제", danger: true, onSelect: () => deleteDay(day) }] : [];
    return [swaps, removal].filter((items) => items.length > 0);
  }

  // [저장]: 초안은 내 여행에 저장한 뒤 이 화면에 그대로 있고, 저장된 여행은 편집을 저장한다
  function saveEdits() {
    if (tripDraft) {
      tripDraft.onSave({ kind: "save" });
      return;
    }
    void save();
  }

  async function save(next: PlanEdits = edits): Promise<TripWithRun | null> {
    const result = await ownSave(() =>
      runAction(() => saveTrip(trip.id, trip.revision, next.itinerary, toTripInput(prefecture, next.period)))
    );
    if (result) {
      setEdits(savedEdits(result.trip.itinerary!, result.trip.input));
      setNotice(null);
    }
    return result;
  }

  // 저장하지 않은 편집이 있으면 먼저 저장하고, 저장한 여행의 revision을 돌려준다. 저장하지 못하면 null
  async function savedRevision(next: PlanEdits = edits): Promise<number | null> {
    if (isSameEdits(next, saved)) {
      return trip.revision;
    }
    return (await save(next))?.trip.revision ?? null;
  }

  // 창은 저장한 일정으로 확인하므로, 저장하지 않은 편집이 있으면 먼저 저장하고 연다.
  // 초안은 내 여행에 저장한 뒤 저장된 여행의 일정 화면에서 연다. AI 기능이 아직 열리지 않았으면 저장하지 않고 알리기만 한다
  async function openSetup(goal: SetupGoal) {
    if (goal === "routes" && !AI_ENABLED) {
      openAiSoonDialog();
      return;
    }
    if (tripDraft) {
      tripDraft.onSave({ kind: goal === "routes" ? "ai" : "schedule" });
      return;
    }
    if ((await savedRevision()) !== null) {
      setSetupGoal(goal);
    }
  }

  // 날짜·숙소·공항을 다 정했는지. 시각은 시간표를 만들 때 창에서도 정한다
  const infoSet =
    period.dates !== null &&
    draft.hotel !== null &&
    draft.arrival_airport !== null &&
    draft.departure_airport !== null;
  // 시각까지 다 정했으면 창 없이 바로 만든다. 입출국 시각과 어긋나는 날은 시간표에서 안내한다
  const readyForSchedule = infoSet && period.times !== null;
  // AI 최적화에 필요한 것(시간표에 필요한 것과 페이스)을 다 정했는지. 정하기 전에는 일차별 최적화 버튼을 두지 않는다
  // (위 [AI로 동선 최적화하기]의 창이 무엇을 정해야 하는지 알려 준다)
  const readyForAi = readyForSchedule && period.pace !== null;

  async function makeSchedule() {
    if (tripDraft || !readyForSchedule) {
      await openSetup("schedule");
      return;
    }
    const revision = await savedRevision();
    if (revision !== null) {
      await createSchedule(revision);
    }
  }

  // 시간표를 만든다. 할 일만 고쳤을 때처럼 다시 만들 날이 없으면 서버가 실행하지 않고 끝내므로 시간표를 바로 보여 준다
  async function createSchedule(revision: number) {
    const result = await runAction(() => startSchedule(trip.id, revision));
    if (result && result.status !== "running") {
      navigate(`/trips/${trip.id}/schedule`);
    }
  }

  // 창의 시각·페이스를 일정과 함께 저장하고 만든다
  async function createFromSetup(goal: SetupGoal) {
    setSetupGoal(null);
    const timesChanged = JSON.stringify(setupDraft.times) !== JSON.stringify(period.times);
    const revision = await savedRevision({
      itinerary: timesChanged ? clearPlannedStarts(draft) : draft,
      period: { ...period, times: setupDraft.times, pace: setupDraft.pace }
    });
    if (revision === null) {
      return;
    }
    if (goal === "schedule") {
      await createSchedule(revision);
    } else {
      await runAction(() => startRoutes(trip.id, revision));
    }
  }

  // 창에서 고칠 곳(날짜·숙소·공항 고르기)을 연다. 날짜 칸은 사이드바 맨 위에 있어 위로 올려 보여 준다
  function fixSetupProblem(kind: TripProblem["kind"]) {
    setSetupGoal(null);
    if (kind === "missing_dates" || kind === "too_many_days") {
      setInfoOpen(true);
      setInfoForm("dates");
      onScrollToTop();
    } else if (kind === "missing_hotel") {
      pickers.openHotelPicker();
    } else if (kind === "missing_arrival_airport") {
      pickers.openAirportPicker("arrival");
    } else if (kind === "missing_departure_airport") {
      pickers.openAirportPicker("departure");
    }
  }

  // 그날 동선만 AI가 정한다. AI를 쓰므로 확인을 받는다. 횟수를 세는 계정에는 1회를 쓴다고 함께 알린다
  async function optimizeDay(day: number) {
    if (!AI_ENABLED) {
      openAiSoonDialog();
      return;
    }
    const question = [
      `${day}일차 순서와 식당만 AI가 정해요. 1~3분쯤 걸려요.`,
      "직접 정한 순서는 바뀌고, 고른 식당과 직접 고친 머무는 시간은 그대로 둬요."
    ];
    if (dirty) {
      question.push("저장하지 않은 편집은 먼저 저장해요.");
    }
    if (credits !== null && !credits.unlimited) {
      question.push("AI 플래닝 1회를 써요.");
    }
    question.push("이 날만 최적화할까요?");
    if (!window.confirm(question.join("\n"))) {
      return;
    }
    const result = await planDays([day]);
    if (result) {
      setDayRun({ runId: result.run!.id, day });
    }
  }

  // 저장하지 않은 편집을 저장하고 그 일차들의 동선만 AI로 다시 만든다
  async function planDays(days: number[]): Promise<TripWithRun | null> {
    const revision = await savedRevision();
    return revision === null ? null : runAction(() => startRoutes(trip.id, revision, days));
  }

  // 이 날만 최적화를 마친 날. 다른 실행을 시작하면(실패해 다시 시도한 실행도) 없다
  const returnDay = dayRun !== null && data.run?.id === dayRun.runId && data.run.status === "succeeded" ? dayRun.day : null;

  // 마지막으로 동선을 만들 때 실패한 날. 그날만 다시 만들 수 있다(실패한 실행이 있으면 다시 시도로 처리).
  // 그 뒤 시각을 바꿔 이동만 하는 날이 되었으면 만들 동선이 없다
  const failedDays =
    data.status === "failed"
      ? []
      : openDays.filter(({ day }) => draft.days[day - 1].route_failure !== null).map(({ day }) => day);
  const noPlaces = draft.days.every((day) => day.stops.length === 0);
  const changedDays = data.changed_days ?? [];
  // 시간표가 지금 일정 그대로인지. 그때는 만들기 대신 보기를 둔다
  const scheduleFresh = trip.schedule !== null && !dirty && changedDays.length === 0;
  const aiLocked = aiCreditsEmpty(credits);
  // AI 동선을 지금은 만들 수 없는지(장소가 없거나 횟수를 다 씀). AI 기능이 아직 열리지 않았으면 누를 수 있게 두고 개발 중이라고 알린다
  const routesLocked = AI_ENABLED && (noPlaces || aiLocked);
  // 횟수를 다 써서 거절됐으면 같은 안내가 막대에 보이므로 이유를 또 보여 주지 않는다
  const shownActionError = aiLocked && actionError === AI_CREDITS_EMPTY_NOTICE ? null : actionError;
  // 권할 다음 행동(파란 버튼): AI로 최적화하기 전에는 AI 최적화(AI 기능이 열려 있고 횟수가 남았을 때), 그 뒤에는 시간표 만들기,
  // 시간표가 지금 일정 그대로면 시간표 보기. 버튼을 쓸 수 있는지는 이와 상관없이 지금 일정 상태로만 정한다
  const recommendAi = AI_ENABLED && !trip.ai_routed && !scheduleFresh && !aiLocked;
  const reviewMessage = noPlaces
    ? `장소를 넣으면 ${AI_ENABLED ? "동선과 시간표를" : "시간표를"} 만들 수 있어요.`
    : dirty
      ? "저장하지 않은 편집이 있어요."
      : scheduleFresh
        ? "시간표까지 만들었어요."
        : trip.schedule
          ? `${formatDays(changedDays)} 시간표를 다시 만들어요.`
          : trip.ai_routed
            ? "순서와 식당을 확인해 주세요."
            : "장소와 방문 순서를 확인해 주세요.";

  const anchorPicks: MapAnchorPicks = {
    hotelId: draft.hotel?.place_id ?? null,
    arrivalId: draft.arrival_airport?.place_id ?? null,
    departureId: draft.departure_airport?.place_id ?? null,
    airports,
    onPickHotel: pickHotel,
    onPickAirport: pickAirport
  };

  // 처음 안내가 비출 곳. 지금 화면에 없는 것은 뺀다(지도를 불러오지 못함, 만드는 중이거나 다른 탭에서 바뀌어 시간표 버튼이 없음).
  // 날짜·숙소·공항은 정할 것이 남았을 때만 비춘다
  const tourSteps: TourStep[] = [
    ...(mapReady ? (["search"] as const) : []),
    "restaurants",
    ...(canEdit && !infoSet ? (["info"] as const) : []),
    ...(canEdit && !conflict ? (["schedule"] as const) : [])
  ];

  // [도움말]: 열어 둔 식당 정보나 고르기 창을 닫고 처음 안내를 다시 보여 준다.
  // 지도가 뜨기 전에 눌렀어도, 닫은 뒤에 처음 한 번 띄우는 안내가 또 뜨지 않게 본 것으로 남긴다
  function openTour() {
    setOverlayRestaurantId(null);
    pickers.close();
    restaurantPicker.close();
    takeFirstGuide("tour");
    setTour({ name: "tour", index: 0 });
  }

  // 방금 넣은 카드. 카드 안내를 보는 동안에는 안내하는 카드다(연달아 담은 다른 곳이 그사이에 들어와 알림이 바뀌어도 그대로 비춘다)
  const newStopId = tour?.stopId ?? (notice && "stopId" in notice ? notice.stopId : undefined);

  // 일정의 카드 하나. 끌어다니는 카드(overlay)는 접은 모습으로 그린다
  function renderStop(
    info: DayInfo,
    stop: ItineraryStop,
    numbers: Map<string, number>,
    drag: StopDragProps | undefined,
    // 끄는 동안 마우스를 따라다니는 카드이면, 놓았을 때의 끼니(들를 곳은 null)
    overlay?: { mealType: MealType | null }
  ) {
    const { day } = info;
    const placeId = stopPlaceId(stop);
    const fresh = !overlay && newStopId === stop.id;
    const opened = openStops.card(stop.id, day, placeId);
    // 카드를 펼친 동안은 말풍선이 펼친 내용을 가려 숨긴다
    const guide =
      stop.id === dragGuideId && !opened.open ? (
        <GuideBubble place="grip" text="끌어서 순서를 바꿀 수 있어요" onClose={() => setDragGuideId(null)} />
      ) : null;
    const card = {
      title: stopName(stop),
      stay: stop.stay.minutes,
      photo: placeId === null ? undefined : photoFor(placeId),
      fresh,
      drag: drag && { ...drag, guide },
      ...opened,
      // 끄는 동안에는 접어서 다른 카드가 크게 밀리지 않게 한다. 카드 안내는 둘째 단계부터 카드를 펼쳐 그 안을 비춘다
      ...(overlay || drag?.dragging ? { open: false } : tour?.stopId === stop.id && tour.index > 0 ? { open: true } : {})
    };
    const name = stopName(stop);
    const common = {
      disabled: locked,
      moves: moveChoices(day, stop),
      onStayChange: (minutes: number) => updateItinerary(setStay(draft, day, stop.id, minutes)),
      onRemove: () => editWithNotice(removeStop(draft, day, stop.id), "removed", `삭제했어요: ${name}`)
    };

    if (isMeal(stop)) {
      const label = MEAL_LABELS[overlay?.mealType ?? stop.meal_type];
      const anchors = dayAnchorKinds(day, lastDay);
      const near = nearMeal(
        draft.days[day - 1].stops,
        stop,
        anchorPlace(draft, anchors.start),
        anchorPlace(draft, anchors.end),
        draft.hotel
      );
      const nearName = near && (near.isHotel ? "숙소" : near.name);
      return (
        <MealStopCard
          {...card}
          label={stop.planned_start && !overlay ? `${label} · ${stop.planned_start}쯤` : label}
          unset={stop.restaurant === null}
          badge={fresh ? "방금 넣음" : trip.ai_routed && stop.chosen ? "고른 식당" : undefined}
          notes={
            near && near.distanceM !== null && near.distanceM > MEAL_NEARBY_MAX_M ? (
              <p className="trip-meal-note">
                식당이 {nearName}에서 {formatDistance(near.distanceM)} 떨어져 있어요.
              </p>
            ) : undefined
          }
        >
          <MealControls
            {...common}
            name={`${label} ${name}`}
            minutes={stop.stay.minutes}
            nearText={
              near === null
                ? null
                : near.distanceM === null
                  ? `${nearName} 주변에서 먹어요.`
                  : `${nearName}에서 ${formatDistance(near.distanceM)}`
            }
            hasRestaurant={stop.restaurant !== null}
            onPickRestaurant={() => openMealPicker(info, stop, near)}
          />
        </MealStopCard>
      );
    }

    const controls = (
      <VisitControls
        {...common}
        stop={stop}
        onActivityChange={(activity) => updateItinerary(setActivity(draft, day, stop.id, activity))}
        onShowNearbyRestaurants={() => openNearbyPicker(info, stop, "restaurant")}
        onShowNearbyCafes={() => openNearbyPicker(info, stop, "cafe")}
      />
    );
    const badge = fresh ? "방금 넣음" : stop.request_id ? "요청한 장소" : undefined;
    return isFoodVisit(stop) ? (
      <MealStopCard {...card} food={stop.kind} label={stop.category ?? (stop.kind === "cafe" ? "카페" : "바")} badge={badge}>
        {controls}
      </MealStopCard>
    ) : (
      <PlaceStop {...card} number={numbers.get(stop.id)!} badge={badge}>
        {controls}
      </PlaceStop>
    );
  }

  const noticeButton = notice && noticeAction(notice);
  const NoticeIcon =
    notice?.kind === "edit"
      ? NOTICE_ICONS[notice.icon]
      : notice?.kind === "unsaved"
        ? HeartOff
        : notice?.kind === "info"
          ? Info
          : BedDouble;

  return (
    <PlannerLayout
      rail={rail(openTour)}
      sidebar={
        overlayRestaurantId !== null ? (
          <>
            {head}
            <TripRestaurantDetail
              anchorRef={sidebarAnchorRef}
              restaurantId={overlayRestaurantId}
              onBack={() => setOverlayRestaurantId(null)}
              saved={savedRestaurants === null ? null : { ids: savedIds, onToggle: (id) => void onToggleSaved(id) }}
              addChoices={canEdit ? overlayChoices : null}
              disabled={actionPending}
            />
          </>
        ) : (
            <>
            {head}
            {canEdit && failedDays.length > 0 ? (
              <FailedDaysRetry
                notice={failedDaysNotice(credits, true)}
                label={`${formatDays(failedDays)} 동선 다시 만들기`}
                pending={actionPending}
                locked={aiLocked && failedDaysUseCredit(credits)}
                onRetry={() => void planDays(failedDays)}
              />
            ) : null}
            <StickyReviewBar errors={[canEdit ? editError : null, shownActionError]}>
              {canEdit ? (
                conflict ? (
                  <ConflictReviewBar pending={actionPending} onReload={() => setEdits(saved)} onOverwrite={() => void save()} />
                ) : (
                  <TripReviewBar message={reviewMessage} note={aiLocked ? AI_CREDITS_EMPTY_NOTICE : null}>
                    {dirty ? (
                      <button type="button" className="trip-secondary-button" disabled={actionPending} onClick={saveEdits}>
                        저장
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={`${recommendAi ? "trip-primary-button" : "trip-secondary-button"} ${
                        routesLocked ? "is-locked" : ""
                      }`.trim()}
                      disabled={actionPending || routesLocked}
                      onClick={() => void openSetup("routes")}
                    >
                      AI로 동선 최적화하기
                      <AiSoonBadge corner />
                    </button>
                    <button
                      type="button"
                      className={`${recommendAi ? "trip-secondary-button" : "trip-primary-button"} ${
                        noPlaces ? "is-locked" : ""
                      }`.trim()}
                      disabled={actionPending || noPlaces}
                      data-tour="schedule"
                      onClick={() => (scheduleFresh ? navigate(`/trips/${trip.id}/schedule`) : void makeSchedule())}
                    >
                      {scheduleFresh ? "시간표 보기" : "이 동선으로 시간표 만들기"}
                    </button>
                  </TripReviewBar>
                )
              ) : null}
            </StickyReviewBar>

            <TripInfoStrip
              itinerary={draft}
              period={period}
              edit={
                canEdit
                  ? {
                      open: infoOpen,
                      onToggle: () => {
                        setInfoOpen(!infoOpen);
                        setInfoForm(null);
                      },
                      disabled: actionPending,
                      form:
                        infoForm === "dates"
                          ? {
                              kind: "dates",
                              element: (
                                <TripDatesForm
                                  notice={scheduleLossNotice}
                                  dates={period.dates}
                                  dayCount={lastDay}
                                  disabled={actionPending}
                                  onApply={applyDates}
                                  onCancel={() => setInfoForm(null)}
                                />
                              )
                            }
                          : infoForm === "times"
                            ? {
                                kind: "times",
                                element: (
                                  <TripTimesForm
                                    times={period.times}
                                    entryDetail={anchorDetail(period.dates?.entry_date, draft.arrival_airport)}
                                    departureDetail={anchorDetail(period.dates?.departure_date, draft.departure_airport)}
                                    onApply={applyTimes}
                                    onCancel={() => setInfoForm(null)}
                                  />
                                )
                              }
                            : null,
                      onChangeDates: () => setInfoForm("dates"),
                      onChangeTimes: () => setInfoForm("times"),
                      onPickAnchor: (kind: AnchorKind) =>
                        kind === "hotel" ? pickers.openHotelPicker() : pickers.openAirportPicker(kind)
                    }
                  : undefined
              }
            />

            <div className="itinerary-stack" ref={sidebarAnchorRef}>
              {onOpenBrowse ? (
                <SavedRestaurantPool
                  restaurants={savedRestaurants}
                  placedDay={(restaurant) => findPlaceDay(draft, restaurant.google_place_id)}
                  error={savedError}
                  onReload={onReloadSaved}
                  addChoices={canEdit ? savedChoices : null}
                  disabled={actionPending}
                  onUnsave={unsaveRestaurant}
                  onOpenBrowse={onOpenBrowse}
                />
              ) : null}
              <StopDragArea
                itinerary={draft}
                infos={infos}
                onDragStart={() => setDragGuideId(null)}
                onDrop={(order, movedMeal) => updateItinerary(applyOrder(draft, order, movedMeal))}
                onBlocked={(_, day) => setNotice({ kind: "info", text: blockedDayText(infos[day - 1]) })}
                renderOverlay={(stop, mealType) => {
                  const day = draft.days.find((item) => item.stops.includes(stop))!.day;
                  return renderStop(infos[day - 1], stop, new Map([[stop.id, 0]]), undefined, { mealType });
                }}
              >
                {({ order, numbers }) =>
                  draft.days.map((dayPlan) => {
                    const { day } = dayPlan;
                    const info = infos[day - 1];
                    const anchors = dayAnchorKinds(day, lastDay);
                    const cities = dayCities(dayPlan);
                    const choices = dayChoices(day);
                    const conflictText = dayConflict(dayPlan, info);
                    const stopsById = new Map(draft.days.flatMap((item) => item.stops.map((stop) => [stop.id, stop] as const)));
                    const missedMeals = dayPlan.missed_meals.filter((meal) => !findMeal(dayPlan.stops, meal.meal_type));
                    const placeIds = [...dayPlan.stops, ...dayPlan.excluded.map((item) => item.place)].flatMap(
                      (stop) => stopPlaceId(stop) ?? []
                    );
                    const anchorStop = (kind: AnchorKind) => {
                      const place = anchorPlace(draft, kind);
                      return (
                        <AnchorStop
                          kind={kind}
                          placeName={place?.place_name ?? null}
                          {...openStops.anchor(day, place?.place_id ?? null)}
                        />
                      );
                    };

                    return (
                      <TripDaySection
                        key={day}
                        day={day}
                        travelDate={info.travelDate}
                        badge={!dirty && changedDays.includes(day) ? "다시 만들 날" : undefined}
                        actions={
                          canEdit ? (
                            <>
                              {readyForAi && !info.moveOnly && dayPlan.stops.length > 0 && !dayPlan.route_failure ? (
                                <button
                                  type="button"
                                  className="trip-day-reoptimize-button"
                                  disabled={actionPending || aiLocked}
                                  onClick={() => void optimizeDay(day)}
                                >
                                  이 날만 최적화
                                </button>
                              ) : null}
                              {choices.length > 0 ? (
                                <PopupMenu
                                  className="trip-day-move-button trip-day-more"
                                  buttonLabel={`${day}일차 더 보기`}
                                  menuLabel={`${day}일차 바꾸기와 삭제`}
                                  align="right"
                                  disabled={actionPending}
                                  groups={choices}
                                >
                                  <Ellipsis aria-hidden="true" strokeWidth={2.6} />
                                </PopupMenu>
                              ) : null}
                            </>
                          ) : undefined
                        }
                        mapsPlaceIds={dayPlan.stops.flatMap((stop) => stopPlaceId(stop) ?? [])}
                        detail={cities.length > 0 ? cities.join(" → ") : undefined}
                        moveOnly={info.moveOnly}
                        photoCredit={hasShownPhoto(photoFor, placeIds)}
                        dotColor={legendDays.includes(day) ? dayColor(day) : undefined}
                        selected={!allDays && day === selectedDay}
                        onSelect={onSelectDay}
                        returnHere={day === returnDay}
                      >
                        {conflictText ? <p className="trip-day-notice is-error">{conflictText}</p> : null}
                        {dayPlan.route_failure && !info.moveOnly ? (
                          <p className="trip-day-notice is-error">
                            동선을 만들지 못했어요. 장소와 순서는 그대로예요.
                            <span className="trip-day-notice-reason">{dayPlan.route_failure}</span>
                          </p>
                        ) : null}
                        <SortableDay day={day} ids={order[day - 1]}>
                          {anchorStop(anchors.start)}
                          {order[day - 1].map((id) => {
                            const stop = stopsById.get(id)!;
                            return (
                              <SortableStop key={id} id={id} name={stopName(stop)} disabled={locked}>
                                {(drag) => renderStop(info, stop, numbers, canEdit ? drag : undefined)}
                              </SortableStop>
                            );
                          })}
                          {anchorStop(anchors.end)}
                        </SortableDay>
                        {missedMeals.map((meal) => (
                          <p key={meal.meal_type} className="trip-day-note">
                            {MEAL_LABELS[meal.meal_type]}을 넣지 못했어요 — {meal.reason}
                          </p>
                        ))}
                        {canEdit && !info.moveOnly ? (
                          pendingMeal?.day === day ? (
                            <MealSeatPrompt
                              name={pendingMeal.restaurant.name}
                              seats={mealSeats(dayPlan, info)}
                              onPick={(mealType) => {
                                setPendingMeal(null);
                                putMeal(day, mealType, pendingMeal.restaurant, null);
                              }}
                              onCancel={() => setPendingMeal(null)}
                            />
                          ) : (
                            <button
                              type="button"
                              className="trip-add-place-button"
                              disabled={actionPending}
                              onClick={() => startAddPlace(day)}
                            >
                              + 장소 추가
                            </button>
                          )
                        ) : null}
                        {dayPlan.excluded.length > 0 ? (
                          <section className="trip-excluded" aria-label="동선에서 뺀 곳">
                            <p className="trip-excluded-head">동선에서 뺀 곳</p>
                            <ul className="trip-excluded-list">
                              {dayPlan.excluded.map(({ place, reason }) => (
                                <CollectedStop
                                  key={place.id}
                                  kind={place.kind}
                                  title={place.place_name}
                                  subtitle={reason}
                                  photo={photoFor(place.place_id)}
                                  action={
                                    canEdit ? (
                                      <button
                                        type="button"
                                        className="trip-place-move"
                                        disabled={actionPending}
                                        onClick={() =>
                                          editWithNotice(
                                            restoreExcluded(draft, day, place.id),
                                            "added",
                                            `${day}일차 맨 뒤에 넣었어요: ${place.place_name}`,
                                            place.id
                                          )
                                        }
                                      >
                                        다시 넣기
                                      </button>
                                    ) : undefined
                                  }
                                />
                              ))}
                            </ul>
                          </section>
                        ) : null}
                      </TripDaySection>
                    );
                  })
                }
              </StopDragArea>
              {canEdit ? (
                lastDay < MAX_TRIP_DAYS ? (
                  <div className="plan-add-schedule-row">
                    <button type="button" className="plan-add-schedule-button" disabled={actionPending} onClick={addDay}>
                      <span className="plan-add-schedule-button-content">
                        <span className="plan-add-schedule-icon" aria-hidden="true">
                          +
                        </span>
                        <span className="plan-add-schedule-label">일차 추가</span>
                      </span>
                    </button>
                  </div>
                ) : (
                  <p className="trip-day-note">일정은 최대 {MAX_TRIP_DAYS}일까지 만들 수 있어요.</p>
                )
              ) : null}
            </div>

            {exclusions.length > 0 ? (
              <section className="trip-summary-section trip-planner-section">
                <h3 className="trip-summary-title">일정에 넣지 못한 요청 장소</h3>
                <ul className="trip-summary-list">
                  {exclusions.map((exclusion, index) => (
                    <li key={`${exclusion.request_id}-${index}`} className="trip-summary-item">
                      <strong>{exclusion.place_name}</strong>
                      <span className="trip-summary-subtext">{exclusion.reason}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {/* 사이드바 아래에 붙는 알림. 맨 끝에 두어야 스크롤해도 보이는 영역 아래에 붙는다 */}
            {notice ? (
              <div
                className={`trip-place-notice ${noticeButton ? "has-action" : ""} ${
                  notice.kind === "edit" && notice.icon === "added" ? "is-added" : ""
                }`.trim()}
                role="status"
              >
                <NoticeIcon aria-hidden="true" />
                <p>{notice.text}</p>
                {noticeButton ? (
                  <button type="button" className="trip-place-notice-action" onClick={noticeButton.run}>
                    {noticeButton.label}
                  </button>
                ) : null}
              </div>
            ) : null}
          </>
        )
      }
      drawers={
        canEdit ? (
          <>
            {aiSoonDialog}
            {pickers.drawers}
            {restaurantPicker.drawer}
            {setupGoal ? (
              <TripSetupDialog
                goal={setupGoal}
                tripId={trip.id}
                prefecture={prefecture}
                itinerary={draft}
                dates={period.dates}
                draft={setupDraft}
                onDraftChange={setSetupDraft}
                pending={actionPending}
                onClose={() => setSetupGoal(null)}
                onCreate={() => void createFromSetup(setupGoal)}
                onFix={fixSetupProblem}
              />
            ) : null}
          </>
        ) : null
      }
      map={
        <>
          <GooglePlanMap
            points={mapPoints}
            fallbackQuery={mapFallbackQuery(prefecture)}
            routeFitRequestId={mapFitRequestId}
            highlightedPlaceId={openStops.highlightedPlaceId}
            itineraryDayOptions={mapDayOptions}
            // 지도에서 장소를 눌러 담을 수 있다(고칠 수 있을 때만)
            onAddPlaceToDayFromMap={
              locked
                ? undefined
                : searchDay
                  ? addFromSearch
                  : (day, place, asVisit) => addSelectedPlace(day, place, asVisit)
            }
            anchorPicks={locked ? undefined : anchorPicks}
            {...pickers.mapProps}
            // 식당 창을 연 동안은 지도에서 누른 장소를 그 창의 방법으로 넣는다
            {...restaurantPicker.mapProps}
            overlayRestaurants={overlayPoints}
            selectedOverlayRestaurantId={overlayRestaurantId}
            onSelectOverlayRestaurant={openOverlayRestaurant}
            itineraryFoodBadges={foodBadges}
            onViewportChange={(area) => {
              mapViewRef.current = area;
            }}
            onMapReady={setMapReady}
          />
          {restaurantPicker.isOpen ? null : (
            <div className="map-tools">
              {mapReady ? (
                <MapSearch
                  map={mapReady.map}
                  mapCard={mapReady.card}
                  searchDay={searchDay}
                  onEndSearchDay={() => setAddingDay(null)}
                  dayOptions={mapDayOptions}
                  locked={locked}
                  placedIds={[
                    ...draft.days.flatMap(({ stops }) => stops.map(stopPlaceId)),
                    anchorPicks.hotelId,
                    anchorPicks.arrivalId,
                    anchorPicks.departureId
                  ].join()}
                  placedReason={placedReason}
                  onAdd={addFromSearch}
                  anchorPicks={anchorPicks}
                  onAddRestaurant={addRestaurantFromSearch}
                  onOpenRestaurant={openOverlayRestaurant}
                  openRestaurantId={overlayRestaurantId}
                />
              ) : null}
              <MapRestaurantControls
                scopes={overlayScopes}
                onScopesChange={changeOverlayScopes}
                load={mapRestaurants.load}
                onReload={mapRestaurants.reload}
                categories={overlayCategoryChoices}
                selectedCategories={overlayCategories}
                onCategoriesChange={setOverlayCategories}
                leading={<AllDaysButton on={allDays} onToggle={onToggleAllDays} />}
                legend={allDays ? <DayLegend days={legendDays} /> : undefined}
              />
            </div>
          )}
          {tour && !covered ? (
            <PlanTour
              steps={tour.name === "tour" ? tourSteps : CARD_TOURS[tour.name]}
              index={tour.index}
              endLabel={tour.name === "tour" ? "시작하기" : "확인"}
              onMove={(index) => setTour({ ...tour, index })}
              onClose={() => setTour(null)}
            />
          ) : null}
        </>
      }
    />
  );
}

// 시각 줄의 설명(예: "12/18(금) · 후쿠오카 공항")
function anchorDetail(date: string | undefined, airport: SelectedPlace | null): string {
  return `${date ? formatTripDate(date) : "날짜 미정"} · ${airport?.place_name ?? "공항 미정"}`;
}
