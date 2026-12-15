import { useEffect, useMemo, useState } from "react";
import { BedDouble, CalendarDays, Check, HeartOff, Trash2 } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { confirmTripStage, saveTripPlaces } from "../../api";
import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import AddPlaceControl from "../../components/trip/AddPlaceControl";
import ManualAiDialog, { aiSettingsDraft } from "../../components/trip/ManualAiDialog";
import PlaceEditControls from "../../components/trip/PlaceEditControls";
import SavedRestaurantPool from "../../components/trip/SavedRestaurantPool";
import TripAnchorStrip, { TripAnchorRow } from "../../components/trip/TripAnchorStrip";
import TripDatesForm from "../../components/trip/TripDatesForm";
import TripDaySection from "../../components/trip/TripDaySection";
import TripReviewBar, { ConflictReviewBar, StickyReviewBar, changedDaysText } from "../../components/trip/TripReviewBar";
import { CollectedHead, CollectedStop } from "../../components/trip/TripStops";
import {
  AI_CREDITS_EMPTY_NOTICE,
  aiCreditsEmpty,
  confirmUsesCredit,
  lastCreditNotice,
  useAiCredits
} from "../../lib/aiCredits";
import {
  MAX_TRIP_DAYS,
  addPlace,
  findPlaceDay,
  isFoodPlace,
  movePlace,
  removeDay,
  removePlace,
  resizeDays,
  setActivity,
  swapDays,
  toFoodPlace,
  toTripPlace
} from "../../lib/placesDraft";
import { drinkKindFromTypes, foodKindOfPlace, isLodgingPlace, restaurantKindFromTypes } from "../../lib/placeKinds";
import { hasShownPhoto } from "../../lib/placePhotos";
import { savedFoodKind } from "../../lib/savedRestaurants";
import { PLACE_LOAD_ERROR, toSelectedPlace, type AutocompletePlace } from "../../lib/selectedPlace";
import type { DraftContinuation } from "../../lib/tripDraft";
import { addDays, countTripDays, formatDays, formatTripDate, formatTripLength } from "../../lib/tripFormat";
import { mapFallbackQuery } from "../../lib/tripMap";
import type {
  FoodKind,
  ManualAiSettings,
  RouteRunProblem,
  SavedRestaurant,
  SelectedPlace,
  TripDates,
  TripDayPlaces,
  TripMealRestaurant,
  TripPlace,
  TripPlacesDocument,
  TripWithRun
} from "../../types";
import { changedDates, isSamePlaceEdits, placeMapPoints, savedPlaceEdits } from "./placesView";
import type { TripStagePageProps } from "./tripStagePage";
import { useEditDraft } from "./useEditDraft";
import { useOpenStops } from "./useOpenStops";
import { useUnsavedEdits } from "./useUnsavedEdits";
import { usePlaceAnchorPickers } from "./usePlaceAnchorPickers";
import { type RestaurantPickRequest, useRestaurantPicker } from "./useRestaurantPicker";

// 관광지 추가로 먹고 마시는 곳을 넣었을 때 알림을 보여 주는 시간(ms)
const PLACE_NOTICE_MS = 4000;
// 장소를 지우거나 찜을 풀었을 때 되돌리기 알림을 보여 주는 시간(ms)
const UNDO_NOTICE_MS = 6000;

// 사이드바 아래 알림: 먹고 마시는 곳을 식당·카페 칸에 넣음(그 카드에 "방금 넣음"), 장소를 지움(지우기 전 편집본으로 되돌리기),
// 찜한 식당 칸에서 찜을 풂(다시 찜하기), 관광지 추가로 고른 호텔을 숙소로 정함(고른 날 관광지 칸으로 옮기기),
// 숙소가 있어 고른 호텔을 관광지 칸에 넣음(그 카드에 "방금 넣음", 숙소로 바꾸기)
type PlaceNotice =
  | { kind: "added"; placeId: string; text: string }
  | { kind: "removed"; text: string; before: TripPlacesDocument }
  | { kind: "unsaved"; text: string; restaurantId: string }
  | { kind: "hotelSet"; text: string; place: SelectedPlace; day: number }
  | { kind: "hotelKept"; text: string; place: SelectedPlace };

// AI 동선이 있는 직접 일정에서 날짜·일차 수를 바꾸면(저장할 때) 동선·시간표가 지워진다. 새 날짜로 AI 동선을 다시 만들 수 있다
const AI_RESET_NOTICE =
  "날짜나 일차 수를 바꾸면 AI가 만든 동선과 시간표가 지워져요. 모아 둔 장소는 그대로 남아서 AI로 다시 만들 수 있어요.";

// 관광지 주변에서 넣는 곳: 식당(바 포함), 카페
type NearbyGroup = "restaurant" | "cafe";

// 초안을 저장하고 AI 창을 이어서 열 때 주소에 남기는 표시(TripPlannerPage가 옮기면서 넣는다)
export interface AiDialogRequest {
  openAiDialog?: boolean;
}

// 초안(처음 저장하기 전의 직접 일정)의 장소 화면이 하는 일. 고친 것은 알려 이 탭에 남기고,
// 저장하는 버튼은 초안을 내 여행에 저장한 뒤 이어서 한다
export interface PlaceDraftHandlers {
  // 처음 그릴 편집본과 정한 날짜(새로고침하기 전에 고치던 것)
  places: TripPlacesDocument;
  dates: TripDates | null;
  // 고칠 때마다 부른다
  onChange: (places: TripPlacesDocument, dates: TripDates | null) => void;
  // [저장]·[직접 순서 정하기]·[AI로 동선 만들기]: 초안을 저장하고 이어서 한다(로그인하지 않았으면 로그인 창부터)
  onSave: (next: DraftContinuation) => void;
}

interface PlaceReviewPageProps extends TripStagePageProps {
  // A가 끝나기 전(실행 중·실패)에는 없다
  places: TripPlacesDocument | null;
  // 저장하지 않은 편집이 있는지 알린다. 페이지를 떠날 때 확인하는 데 쓴다
  onDirtyChange: (dirty: boolean) => void;
  // 고치는 사이 다른 탭에서 장소나 날짜가 바뀌어 충돌을 알릴 때 부른다
  onEditConflict: () => void;
  // 사이드바를 맨 위로 올린다(맨 위에 연 날짜 칸을 보여 줄 때)
  onScrollToTop: () => void;
  // 초안일 때만 있다. 이때 places는 아무것도 넣지 않은 빈 문서라, 고친 것이 있으면 저장하지 않은 편집으로 보인다
  tripDraft?: PlaceDraftHandlers;
  // 직접 일정에서 지금 고치는 장소가 여행 전체에 하나도 없는지 알린다. 단계 막대의 ② 동선을 흐리게 하는 데 쓴다
  onEmptyChange: (empty: boolean) => void;
}

// 그날 관광지들의 도시를 처음 나온 순서대로 중복 없이 모은다. 도시가 없는 관광지는 건너뛴다
function dayCities(dayPlaces: TripDayPlaces): string[] {
  return [...new Set(dayPlaces.places.flatMap((place) => (place.city ? [place.city] : [])))];
}

// 관광지 주변 식당·카페 넣기 창 내용: 관광지 중심, 정한 날짜가 있으면 그날 영업시간, 여행에 이미 넣은 장소
function nearbyPickRequest(
  places: TripPlacesDocument,
  day: number,
  place: TripPlace,
  travelDate: string | null,
  group: NearbyGroup
): RestaurantPickRequest {
  const usedBy = new Map(
    places.days.flatMap((dayPlaces) => dayPlaces.places.map((item) => [item.place_id, `${dayPlaces.day}일차`] as const))
  );
  const cafe = group === "cafe";
  return {
    group,
    title: `${day}일차 주변 ${cafe ? "카페" : "식당"} 넣기`,
    near: place.place_name,
    note: `고른 ${cafe ? "카페는" : "식당은"} 식당·카페 칸에 들어가요`,
    confirmLabel: cafe ? "이 카페 넣기" : "이 식당 넣기",
    mapPickLabel: cafe ? "카페로 넣기" : "식당으로 넣기",
    center: { latitude: place.latitude, longitude: place.longitude },
    travelDate,
    meal: null,
    currentRestaurant: null,
    usedBy
  };
}

// 주변 창에서 고른 곳의 종류. 목록에서 고른 곳은 DB 음식 종류(바면 바)로, 지도에서 고른 곳은 Google 장소 종류로 정한다.
// 식당 창에서는 식당이나 바, 카페 창에서는 카페나 바가 된다
function pickedFoodKind(group: NearbyGroup, restaurant: TripMealRestaurant, mapTypes: string[] | null): FoodKind {
  if (mapTypes !== null) {
    return group === "restaurant" ? restaurantKindFromTypes(mapTypes) : drinkKindFromTypes(mapTypes);
  }
  if (restaurant.category === "바") {
    return "bar";
  }
  return group === "restaurant" ? "restaurant" : "cafe";
}

// ① 장소: 숙소·공항과 일차별 장소를 모으고 고친 뒤 저장한다. AI 계획은 확정해 동선을 만들고,
// 직접 일정은 동선 페이지에서 순서를 정한다. 순서를 정하지 않으므로 카드에 번호를 붙이지 않는다
export default function PlaceReviewPage(props: PlaceReviewPageProps) {
  if (props.places === null) {
    // A가 끝나기 전에는 진행 상태만 보여 준다
    return (
      <PlannerLayout
        rail={props.rail}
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

  return <PlaceEditor {...props} places={props.places} />;
}

interface PlaceEditorProps extends PlaceReviewPageProps {
  places: TripPlacesDocument;
}

// 장소 문서 편집. 편집은 화면의 편집본에만 반영하고 [저장]이나 확정할 때 서버에 저장한다
function PlaceEditor({
  data,
  places,
  selectedDay,
  onSelectDay,
  mapFitRequestId,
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
  onDirtyChange,
  onEditConflict,
  onScrollToTop,
  tripDraft,
  onEmptyChange
}: PlaceEditorProps) {
  const { trip } = data;
  const navigate = useNavigate();
  const location = useLocation();
  // 직접 일정은 날짜를 정하고 일차를 더하거나 뺄 수 있으며, 순서는 동선 페이지에서 정한다
  const manual = trip.mode === "manual";
  const credits = useAiCredits();
  // 저장된 장소·날짜와 편집본. 고치는 사이 다른 탭에서 여행이 바뀌면 conflict(저장 대신 알림)
  const saved = useMemo(() => savedPlaceEdits(places, data), [places, data]);
  const {
    draft: edits,
    setDraft: setEdits,
    conflict,
    ownSave
  } = useEditDraft(
    saved,
    isSamePlaceEdits,
    onEditConflict,
    tripDraft ? { places: tripDraft.places, dates: tripDraft.dates } : null
  );
  const { places: draft, dates: tripDates } = edits;
  const [dateFormOpen, setDateFormOpen] = useState(false);
  // 관광지 검색창을 연 일차
  const [addingDay, setAddingDay] = useState<number | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  // 사이드바 아래에 잠깐 보여 주는 알림
  const [notice, setNotice] = useState<PlaceNotice | null>(null);
  // 직접 일정의 AI 창. 넣고 있는 값은 창을 닫았다 열어도(날짜·숙소를 고치러 갔다 와도) 남긴다
  const [aiOpen, setAiOpen] = useState(false);
  const [aiSettings, setAiSettings] = useState(() => aiSettingsDraft(trip.mode === "manual" ? trip.input.ai_settings : null));

  // 초안에서 [AI로 동선 만들기]를 눌러 저장했으면(주소에 표시) AI 창을 이어서 연다. 새로고침해도 다시 열리지 않게 표시는 지운다
  useEffect(() => {
    if ((location.state as AiDialogRequest | null)?.openAiDialog) {
      setAiOpen(true);
      navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null });
    }
  }, [location, navigate]);

  // 초안이면 고칠 때마다 알린다(이 탭에 남긴다)
  const onDraftChange = tripDraft?.onChange;
  useEffect(() => {
    onDraftChange?.(draft, tripDates);
  }, [draft, tripDates, onDraftChange]);

  useEffect(() => {
    if (!notice) {
      return;
    }
    const timer = window.setTimeout(() => setNotice(null), notice.kind === "added" ? PLACE_NOTICE_MS : UNDO_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const lastDay = draft.days.length;
  const dirty = !isSamePlaceEdits(edits, saved);
  // 실행 중에는 고칠 수 없다(서버도 실행 중인 여행의 저장을 거절한다)
  const canEdit = data.status !== "running";
  // AI 동선을 만들기 전의 직접 일정에 장소가 하나도 없으면(일차마다가 아니라 여행 전체) 동선을 정할 수 없다.
  // 동선 버튼과 단계 막대의 ② 동선을 흐리게 하고 무엇을 하면 되는지 알린다
  const noPlaces = manual && trip.routes === null && draft.days.every((dayPlaces) => dayPlaces.places.length === 0);
  // AI 동선이 있으면 날짜·일차 수를 바꿀 때 지워진다고 알린다(AI는 날짜를 정해야 쓸 수 있다)
  const aiResultsExist = manual && trip.routes !== null;

  useUnsavedEdits(dirty, onDirtyChange);

  useEffect(() => {
    onEmptyChange(noPlaces);
  }, [noPlaces, onEmptyChange]);

  // 일차별 날짜와 이동만 하는 날. AI 계획은 여행 입력으로 계산한 일차 정보를 쓴다.
  // 직접 일정은 입출국 시각이 없어 일차 정보가 없으므로, 정한 입국일부터 하루씩 세고(날짜를 정하지 않았으면 없음)
  // 이동만 하는 날도 없다
  const dayInfos = data.trip_days
    ? data.trip_days.map((tripDay) => ({ travelDate: tripDay.travel_date, moveOnly: tripDay.move_only }))
    : draft.days.map((dayPlaces) => ({
        travelDate: tripDates ? addDays(tripDates.entry_date, dayPlaces.day - 1) : null,
        moveOnly: false
      }));
  // 다른 곳에서 일차를 줄였으면 고른 날이 여행보다 뒤일 수 있어 마지막 날로 보여 준다
  const mapDay = Math.min(selectedDay, lastDay);
  const mapPoints = useMemo(() => placeMapPoints(draft, mapDay, lastDay), [draft, mapDay, lastDay]);
  // 관광지를 넣을 수 있는 날(이동만 하는 날 제외)
  const placeDays = dayInfos.flatMap((info, index) => (info.moveOnly ? [] : [index + 1]));
  const requestIdByPlaceId = new Map(
    (draft.ai_notes?.requested_places ?? []).map((requested) => [requested.place_id, requested.request_id])
  );
  // 요청 장소를 다시 넣었으면 넣지 못한 요청 장소에서 뺀다
  const includedRequestIds = new Set(
    draft.days.flatMap((dayPlaces) => dayPlaces.places.flatMap((place) => (place.request_id ? [place.request_id] : [])))
  );
  const exclusions = (draft.ai_notes?.requested_place_exclusions ?? []).filter(
    (exclusion) => !includedRequestIds.has(exclusion.request_id)
  );

  // 장소 문서를 고친다. 날짜도 바뀌면(일차를 더하거나 뺌, 날짜 바꾸기) 함께 넘긴다.
  // 다른 편집을 하면 지운 장소 되돌리기 알림은 닫는다(되돌리면 그 편집까지 사라지므로)
  function updateDraft(next: TripPlacesDocument, dates: TripDates | null = tripDates) {
    setEdits({ places: next, dates });
    setEditError(null);
    setNotice((current) => (current?.kind === "removed" ? null : current));
  }

  // 장소를 지우고, 잠깐 되돌릴 수 있게 알린다. 되돌리면 지우기 전 편집본으로 돌아가 적어 둔 활동도 그대로다
  function deletePlace(day: number, place: TripPlace) {
    updateDraft(removePlace(draft, day, place.place_id));
    setNotice({ kind: "removed", text: `장소를 지웠어요: ${place.place_name}`, before: draft });
  }

  function undoDelete(before: TripPlacesDocument) {
    setEdits({ places: before, dates: tripDates });
    setNotice(null);
  }

  // 찜한 식당 칸에서 하트를 누르면 찜을 풀고(칸에서 빠진다), 잠깐 되돌릴 수 있게 알린다.
  // 찜을 풀지 못하면 카드가 돌아오고 칸에 이유가 나오므로 알림을 닫는다
  function unsaveRestaurant(restaurant: SavedRestaurant) {
    const { restaurant_id: restaurantId } = restaurant;
    setNotice({ kind: "unsaved", text: `찜을 풀었어요: ${restaurant.name}`, restaurantId });
    void onToggleSaved(restaurantId).then((ok) => {
      if (!ok) {
        setNotice((current) => (current?.kind === "unsaved" && current.restaurantId === restaurantId ? null : current));
      }
    });
  }

  // 되돌리면 다시 찜한다. 찜한 순서로 놓는 칸이라 맨 뒤로 돌아온다
  function undoUnsave(restaurantId: string) {
    setNotice(null);
    void onToggleSaved(restaurantId);
  }

  // 숙소로 정한 호텔을 관광지로 옮긴다(알림의 [관광지로 넣기]): 숙소를 다시 비우고 고른 날 관광지 칸에 넣는다.
  // 그사이 숙소 고르기 창으로 숙소를 바꿨으면 그 숙소는 그대로 둔다
  function moveHotelToAttractions(place: SelectedPlace, day: number) {
    const cleared = draft.hotel?.place_id === place.place_id ? { ...draft, hotel: null } : draft;
    updateDraft(addPlace(cleared, day, toTripPlace(place, requestIdByPlaceId.get(place.place_id) ?? null)));
    setNotice(null);
  }

  // 관광지 칸에 넣은 호텔을 숙소로 정한다(알림의 [숙소로 바꾸기]): 관광지 칸에서 빼고 숙소를 바꾼다
  function makeHotel(place: SelectedPlace) {
    const day = findPlaceDay(draft, place.place_id);
    updateDraft({ ...(day === null ? draft : removePlace(draft, day, place.place_id)), hotel: place });
    setNotice(null);
  }

  // 알림 오른쪽 버튼의 글과 할 일
  function noticeAction(current: Exclude<PlaceNotice, { kind: "added" }>): { label: string; run: () => void } {
    switch (current.kind) {
      case "removed":
        return { label: "되돌리기", run: () => undoDelete(current.before) };
      case "unsaved":
        return { label: "되돌리기", run: () => undoUnsave(current.restaurantId) };
      case "hotelSet":
        return { label: "관광지로 넣기", run: () => moveHotelToAttractions(current.place, current.day) };
      case "hotelKept":
        return { label: "숙소로 바꾸기", run: () => makeHotel(current.place) };
    }
  }

  const pickers = usePlaceAnchorPickers({
    prefecture: trip.input.prefecture,
    hotel: draft.hotel,
    arrivalAirport: draft.arrival_airport,
    departureAirport: draft.departure_airport,
    hotelAreaNote: draft.ai_notes
      ? `AI 추천 숙박 권역: ${draft.ai_notes.hotel_area} · ${draft.ai_notes.hotel_reason}`
      : null,
    onChange: (change) => updateDraft({ ...draft, ...change }),
    onError: setEditError
  });
  const restaurantPicker = useRestaurantPicker(savedIds);
  const openStops = useOpenStops(selectedDay, onSelectDay);

  // 찜한 식당을 그날 식당·카페 칸에 넣는다(주변 식당·카페로 넣을 때와 같은 자리와 종류 규칙)
  function addSavedRestaurant(restaurant: SavedRestaurant, day: number) {
    updateDraft(addPlace(draft, day, toFoodPlace(restaurant, savedFoodKind(restaurant))));
    setNotice({
      kind: "added",
      placeId: restaurant.google_place_id,
      text: `${day}일차 식당·카페 칸에 넣었어요: ${restaurant.name}`
    });
    onSelectDay(day);
  }

  // 관광지 주변 식당·카페 창을 연다. 고른 곳은 식당·카페 칸에 넣고(동선 순서는 가장 가까운 관광지 바로 뒤),
  // 이미 여행에 있는 장소는 넣지 않는다
  function openNearbyPicker(day: number, place: TripPlace, travelDate: string | null, group: NearbyGroup) {
    // 다른 날에서 열면 날만 바꾸고 지도는 찾는 반경에 맞춘다
    if (day !== selectedDay) {
      onSelectDay(day, false);
    }
    restaurantPicker.open(nearbyPickRequest(draft, day, place, travelDate, group), (restaurant, mapTypes) => {
      const existingDay = findPlaceDay(draft, restaurant.google_place_id);
      if (existingDay !== null) {
        return `이미 ${existingDay}일차에 있는 장소예요: ${restaurant.name}`;
      }
      updateDraft(addPlace(draft, day, toFoodPlace(restaurant, pickedFoodKind(group, restaurant, mapTypes))));
      return null;
    });
  }

  // 검색하거나 지도에서 고른 장소를 넣는다. 이미 여행에 있는 장소(숙소 포함)는 넣지 않는다.
  // 관광지는 관광지 칸에 넣는다(동선 순서는 그날 맨 뒤). 먹고 마시는 곳(Google 대표 종류로 나누고, 없으면 종류 목록으로 나눈다)은
  // 식당·카페 칸에 넣고 알린다. 호텔(숙박하는 곳)은 숙소가 비어 있으면 숙소로 정하고, 숙소가 있으면 바꾸지 않고 관광지 칸에 넣어 알린다
  function addSelectedPlace(day: number, selection: AutocompletePlace) {
    const selected = toSelectedPlace(selection);
    if (!selected) {
      setEditError(PLACE_LOAD_ERROR);
      return;
    }
    const existingDay = findPlaceDay(draft, selected.place_id);
    if (existingDay !== null) {
      setEditError(`이미 ${existingDay}일차에 있는 장소예요: ${selected.place_name}`);
      return;
    }
    if (draft.hotel?.place_id === selected.place_id) {
      setEditError(`이미 숙소로 정한 곳이에요: ${selected.place_name}`);
      return;
    }
    const foodKind = foodKindOfPlace(selection.primaryType, selection.types ?? []);
    const lodging = isLodgingPlace(selection.primaryType, selection.types ?? []);
    if (foodKind !== null) {
      updateDraft(addPlace(draft, day, toTripPlace(selected, null, foodKind)));
      setNotice({
        kind: "added",
        placeId: selected.place_id,
        text: `먹고 마시는 곳이라 식당·카페 칸에 넣었어요: ${selected.place_name}`
      });
    } else if (lodging && draft.hotel === null) {
      updateDraft({ ...draft, hotel: selected });
      setNotice({ kind: "hotelSet", text: `호텔이라 숙소로 정했어요: ${selected.place_name}`, place: selected, day });
    } else if (lodging) {
      updateDraft(addPlace(draft, day, toTripPlace(selected, requestIdByPlaceId.get(selected.place_id) ?? null)));
      setNotice({ kind: "hotelKept", text: `숙소가 이미 있어 관광지로 넣었어요: ${selected.place_name}`, place: selected });
    } else {
      updateDraft(addPlace(draft, day, toTripPlace(selected, requestIdByPlaceId.get(selected.place_id) ?? null)));
    }
    setAddingDay(null);
    onSelectDay(day);
  }

  // 일차를 줄여 고른 날이 여행보다 뒤가 되면 마지막 날을 고른다
  function keepSelectedDayWithin(dayCount: number) {
    if (selectedDay > dayCount) {
      onSelectDay(dayCount);
    }
  }

  // 정한 날짜의 기간만큼 일차를 맞춘다. 지워지는 뒷날에 장소가 있으면 함께 지울지 묻는다
  function applyTripDates(next: TripDates) {
    const dayCount = countTripDays(next.entry_date, next.departure_date);
    const removedDays = draft.days.slice(dayCount).filter((dayPlaces) => dayPlaces.places.length > 0);
    const removedPlaceCount = removedDays.reduce((count, dayPlaces) => count + dayPlaces.places.length, 0);
    if (
      removedPlaceCount > 0 &&
      !window.confirm(
        `${formatDays(removedDays.map((dayPlaces) => dayPlaces.day))} 장소 ${removedPlaceCount}곳이 함께 지워져요. 날짜를 바꿀까요?`
      )
    ) {
      return;
    }
    updateDraft(resizeDays(draft, dayCount), next);
    setDateFormOpen(false);
    keepSelectedDayWithin(dayCount);
  }

  // 맨 뒤에 빈 날을 더한다. 날짜를 정했으면 출국일을 하루 늦춘다
  function addDay() {
    if (aiResultsExist && !window.confirm(`${AI_RESET_NOTICE} 일차를 더할까요?`)) {
      return;
    }
    updateDraft(
      resizeDays(draft, lastDay + 1),
      tripDates && { ...tripDates, departure_date: addDays(tripDates.departure_date, 1) }
    );
  }

  // 그날과 그날 장소를 지우고 뒷날들을 하루씩 당긴다. 날짜를 정했으면 출국일을 하루 앞당긴다
  function deleteDay(day: number) {
    const placeCount = draft.days[day - 1].places.length;
    const question = placeCount > 0 ? `${day}일차와 그날 장소 ${placeCount}곳을 지울까요?` : `${day}일차를 지울까요?`;
    if ((placeCount > 0 || aiResultsExist) && !window.confirm(aiResultsExist ? `${AI_RESET_NOTICE} ${question}` : question)) {
      return;
    }
    updateDraft(
      removeDay(draft, day),
      tripDates && { ...tripDates, departure_date: addDays(tripDates.departure_date, -1) }
    );
    keepSelectedDayWithin(lastDay - 1);
  }

  // [저장]: 초안은 내 여행에 저장한 뒤 이 화면에 그대로 있고, 저장된 여행은 편집을 저장한다
  function saveEdits() {
    if (tripDraft) {
      tripDraft.onSave({ kind: "save" });
      return;
    }
    void save();
  }

  async function save(): Promise<TripWithRun | null> {
    const result = await ownSave(() =>
      runAction(() => saveTripPlaces(trip.id, trip.revision, draft, changedDates(edits, saved)))
    );
    if (result) {
      // 서버가 다듬은 값(식당의 비운 활동 → 식사 등)으로 편집본을 맞춘다. 장소를 저장한 응답에는 장소 문서가 있다
      setEdits(savedPlaceEdits(result.trip.places!, result));
    }
    return result;
  }

  // 저장하지 않은 편집이 있으면 먼저 저장하고, 그 문서로 동선을 만든다
  async function saveAndConfirm() {
    let revision = trip.revision;
    if (dirty) {
      const saved = await save();
      if (!saved) {
        return;
      }
      revision = saved.trip.revision;
    }
    await runAction(() => confirmTripStage(trip.id, "places", revision));
  }

  // AI 창은 저장한 장소로 확인하므로, 저장하지 않은 편집이 있으면 먼저 저장하고 연다(직접 일정).
  // 초안은 내 여행에 저장한 뒤 저장된 여행의 장소 화면에서 연다
  async function saveAndOpenAiDialog() {
    if (tripDraft) {
      tripDraft.onSave({ kind: "ai" });
      return;
    }
    if (dirty && !(await save())) {
      return;
    }
    setAiOpen(true);
  }

  // AI 창의 설정을 장소와 함께 저장하고, 그 장소로 동선을 만든다. 끝나면 동선 페이지로 옮겨 간다
  async function createAiRoutes(settings: ManualAiSettings) {
    setAiOpen(false);
    const saved = await ownSave(() => runAction(() => saveTripPlaces(trip.id, trip.revision, draft, null, settings)));
    if (saved) {
      await runAction(() => confirmTripStage(trip.id, "places", saved.trip.revision));
    }
  }

  // AI 창에서 고칠 곳(날짜·숙소·공항 고르기)을 연다. 날짜 칸은 사이드바 맨 위에 있어 위로 올려 보여 준다
  function fixAiProblem(kind: RouteRunProblem["kind"]) {
    setAiOpen(false);
    if (kind === "missing_dates" || kind === "too_many_days") {
      setDateFormOpen(true);
      onScrollToTop();
    } else if (kind === "missing_hotel") {
      pickers.openHotelPicker();
    } else if (kind === "missing_arrival_airport") {
      pickers.openAirportPicker("arrival");
    } else if (kind === "missing_departure_airport") {
      pickers.openAirportPicker("departure");
    }
  }

  // 저장하지 않은 편집이 있으면 먼저 저장하고 동선 페이지로 옮긴다(직접 일정). 초안은 내 여행에 저장한 뒤 옮긴다
  async function saveAndOpenRoutes() {
    if (tripDraft) {
      tripDraft.onSave({ kind: "routes" });
      return;
    }
    if (dirty && !(await save())) {
      return;
    }
    navigate(`/trips/${trip.id}/routes`);
  }

  // AI 계획은 장소 계획을 확인할 때 확정 안내를 보여 주고, 직접 일정은 늘 동선 페이지로 가는 막대를 보여 준다
  const reviewing = !manual && data.status === "review" && trip.stage === "places";
  const laterResultsExist = trip.stage === "routes" || trip.stage === "schedule";
  const reviewMessage = noPlaces
    ? "관광지를 넣으면 동선을 정할 수 있어요."
    : dirty
      ? "저장하지 않은 편집이 있어요."
      : manual
        ? "장소를 다 모았으면 동선을 정해요."
        : trip.routes
          ? "저장한 장소로 동선을 다시 만들어요."
          : "장소 계획이 끝났어요. 도시와 관광지를 확인한 뒤 동선을 만들어요.";
  const reviewNotes = dirty
    ? [laterResultsExist ? "저장하면 동선·시간표를 다시 확정해야 해요. 확정할 때 바뀐 날만 다시 만들어요." : null]
    : manual
      ? [noPlaces ? null : "AI가 순서와 점심·저녁을 정하거나, 직접 순서를 정할 수 있어요."]
      : [changedDaysText(data.changed_days, "동선을")];
  const infoTitle = manual ? "날짜와 숙소·공항" : "숙소와 공항";
  // 알림 오른쪽 버튼(먹고 마시는 곳을 넣었다는 알림에는 없다)
  const noticeButton = notice && notice.kind !== "added" ? noticeAction(notice) : null;
  // 동선 만들기가 AI 플래닝 횟수를 쓰는지. 직접 일정의 AI 창은 설정을 바꾸면 다시 만들 날이 달라져 늘 쓰는 것으로 본다
  const usesCredit =
    manual ||
    confirmUsesCredit(credits, dirty, data.changed_days, trip.routes?.failed_route_days.map((item) => item.day) ?? []);
  // 횟수를 다 썼으면 동선 만들기를 흐리게 두고 안내 둘째 줄로 알린다
  const aiLocked = aiCreditsEmpty(credits) && usesCredit;
  // 마지막 1회를 쓰는 때면 안내 끝 줄로 알린다. 직접 일정은 횟수를 쓰는 버튼이 AI 창에 있어 거기서 알린다
  const lastCredit = !manual && usesCredit ? lastCreditNotice(credits, "시간표는") : null;
  // 횟수를 다 써서 거절됐으면 같은 안내가 이미 보이므로(막대 둘째 줄, 실패 카드) 이유를 또 보여 주지 않는다
  const shownActionError = aiLocked && actionError === AI_CREDITS_EMPTY_NOTICE ? null : actionError;

  return (
    <PlannerLayout
      rail={rail}
      sidebar={
        <>
          {head}
          <StickyReviewBar errors={[canEdit ? editError : null, shownActionError]}>
            {canEdit && (manual || dirty || reviewing) ? (
              conflict ? (
                <ConflictReviewBar pending={actionPending} onReload={() => setEdits(saved)} onOverwrite={() => void save()} />
              ) : (
                <TripReviewBar
                  message={reviewMessage}
                  notes={aiLocked ? [AI_CREDITS_EMPTY_NOTICE] : [...reviewNotes, lastCredit]}
                >
                  {dirty ? (
                    <button type="button" className="trip-secondary-button" disabled={actionPending} onClick={saveEdits}>
                      저장
                    </button>
                  ) : null}
                  {manual ? (
                    <>
                      <button
                        type="button"
                        className={`trip-primary-button ${noPlaces || aiLocked ? "is-locked" : ""}`.trim()}
                        disabled={actionPending || noPlaces || aiLocked}
                        onClick={saveAndOpenAiDialog}
                      >
                        AI로 동선 만들기
                      </button>
                      {/* AI 동선이 생긴 뒤에는 동선 페이지가 AI 동선 화면이다(거기서도 순서를 옮길 수 있다) */}
                      <button
                        type="button"
                        className={`trip-secondary-button ${noPlaces ? "is-locked" : ""}`.trim()}
                        disabled={actionPending || noPlaces}
                        onClick={saveAndOpenRoutes}
                      >
                        {trip.routes ? "동선 보기" : "직접 순서 정하기"}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className={`trip-primary-button ${aiLocked ? "is-locked" : ""}`.trim()}
                      disabled={actionPending || aiLocked}
                      onClick={saveAndConfirm}
                    >
                      이 장소로 동선 만들기
                    </button>
                  )}
                </TripReviewBar>
              )
            ) : null}
          </StickyReviewBar>

          {/* 숙소·공항을 고르는 띠. 직접 일정은 여행 날짜 줄을 위에 더한다 */}
          <TripAnchorStrip
            label={infoTitle}
            places={draft}
            onPick={canEdit ? (kind) => (kind === "hotel" ? pickers.openHotelPicker() : pickers.openAirportPicker(kind)) : undefined}
            disabled={actionPending}
          >
            {manual ? (
              <>
                <TripAnchorRow
                  tone="dates"
                  icon={<CalendarDays />}
                  label="여행 날짜"
                  value={
                    tripDates
                      ? `${formatTripDate(tripDates.entry_date)} ~ ${formatTripDate(tripDates.departure_date)} · ${formatTripLength(
                          countTripDays(tripDates.entry_date, tripDates.departure_date)
                        )}`
                      : null
                  }
                  action={
                    canEdit && !dateFormOpen ? (
                      <button
                        type="button"
                        className="trip-anchor-button"
                        disabled={actionPending}
                        onClick={() => setDateFormOpen(true)}
                      >
                        {tripDates ? "날짜 바꾸기" : "날짜 정하기"}
                      </button>
                    ) : undefined
                  }
                />
                {canEdit && dateFormOpen ? (
                  <li className="trip-anchor-form">
                    <TripDatesForm
                      notice={aiResultsExist ? AI_RESET_NOTICE : undefined}
                      dates={tripDates}
                      dayCount={lastDay}
                      disabled={actionPending}
                      onApply={applyTripDates}
                      onCancel={() => setDateFormOpen(false)}
                    />
                  </li>
                ) : null}
              </>
            ) : null}
          </TripAnchorStrip>

          <div className="itinerary-stack">
            {onOpenBrowse ? (
              <SavedRestaurantPool
                restaurants={savedRestaurants}
                placedDay={(restaurant) => findPlaceDay(draft, restaurant.google_place_id)}
                error={savedError}
                onReload={onReloadSaved}
                addDays={canEdit ? placeDays : null}
                disabled={actionPending}
                onAdd={addSavedRestaurant}
                onUnsave={unsaveRestaurant}
                onOpenBrowse={onOpenBrowse}
              />
            ) : null}
            {draft.days.map((dayPlaces) => {
              const day = dayPlaces.day;
              // 장소 문서와 일차별 날짜는 모두 여행의 모든 일차를 같은 순서로 담는다
              const { travelDate, moveOnly } = dayInfos[day - 1];
              const cities = dayCities(dayPlaces);
              // 첫날·마지막 날은 입출국 공항 때문에 순서를 바꾸지 않아, 중간 일차가 둘 이상인 4일 이상 여행에서만 바꾼다
              const swappable = canEdit && day > 1 && day < lastDay && lastDay >= 4;
              // 일차 삭제는 직접 일정에서 한다. 하루는 남긴다
              const deletable = canEdit && manual && lastDay > 1;
              const moveTargets = placeDays.filter((targetDay) => targetDay !== day);
              const attractions = dayPlaces.places.filter((place) => !isFoodPlace(place));
              const foods = dayPlaces.places.filter(isFoodPlace);

              // 고칠 수 있으면 편집, 실행 중이라 고칠 수 없으면 관광지의 활동만 보여 준다
              const placeDetail = (place: TripPlace) =>
                canEdit ? (
                  <PlaceEditControls
                    place={place}
                    moveTargets={moveTargets}
                    disabled={actionPending}
                    aiPlanned={!manual}
                    onActivityChange={(activity) => updateDraft(setActivity(draft, day, place.place_id, activity))}
                    onMove={(targetDay) => updateDraft(movePlace(draft, day, place.place_id, targetDay))}
                    onRemove={() => deletePlace(day, place)}
                    onShowNearbyRestaurants={
                      isFoodPlace(place) ? undefined : () => openNearbyPicker(day, place, travelDate, "restaurant")
                    }
                    onShowNearbyCafes={
                      isFoodPlace(place) ? undefined : () => openNearbyPicker(day, place, travelDate, "cafe")
                    }
                  />
                ) : !isFoodPlace(place) && place.planned_activity ? (
                  <p className="trip-stop-text">{place.planned_activity}</p>
                ) : undefined;
              const collectedStop = (place: TripPlace) => {
                const stopKey = `${day}:${place.place_id}`;
                const food = isFoodPlace(place);
                const fresh =
                  (notice?.kind === "added" && notice.placeId === place.place_id) ||
                  (notice?.kind === "hotelKept" && notice.place.place_id === place.place_id);
                return (
                  <CollectedStop
                    key={place.place_id}
                    kind={food ? place.kind : "attraction"}
                    title={place.place_name}
                    subtitle={food ? (place.category ?? undefined) : undefined}
                    badge={fresh ? "방금 넣음" : place.request_id ? "요청한 장소" : undefined}
                    fresh={fresh}
                    photo={photoFor(place.place_id)}
                    {...openStops.card(stopKey, day, place.place_id)}
                  >
                    {placeDetail(place)}
                  </CollectedStop>
                );
              };

              return (
                <TripDaySection
                  key={day}
                  day={day}
                  travelDate={travelDate}
                  badge={!dirty && data.changed_days?.includes(day) ? "다시 만들 날" : undefined}
                  actions={
                    swappable || deletable ? (
                      <>
                        {swappable ? (
                          <>
                            <button
                              type="button"
                              className="trip-day-move-button"
                              disabled={actionPending || day === 2}
                              aria-label={`${day}일차와 ${day - 1}일차 관광지 바꾸기`}
                              onClick={() => updateDraft(swapDays(draft, day, day - 1))}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="trip-day-move-button"
                              disabled={actionPending || day === lastDay - 1}
                              aria-label={`${day}일차와 ${day + 1}일차 관광지 바꾸기`}
                              onClick={() => updateDraft(swapDays(draft, day, day + 1))}
                            >
                              ↓
                            </button>
                          </>
                        ) : null}
                        {deletable ? (
                          <button
                            type="button"
                            className="day-remove-button"
                            disabled={actionPending}
                            onClick={() => deleteDay(day)}
                          >
                            일차 삭제
                          </button>
                        ) : null}
                      </>
                    ) : undefined
                  }
                  detail={cities.length > 0 ? cities.join(" → ") : undefined}
                  moveOnly={moveOnly}
                  photoCredit={hasShownPhoto(photoFor, dayPlaces.places.map((place) => place.place_id))}
                  selected={day === selectedDay}
                  onSelect={onSelectDay}
                >
                  {/* 장소를 모으는 칸: 관광지, 식당·카페. 이동만 하는 날은 장소를 넣지 않는다 */}
                  {moveOnly ? null : (
                    <>
                      <CollectedHead kind="attraction" title="관광지" count={attractions.length} />
                      {attractions.length === 0 ? <p className="trip-day-note">방문할 관광지가 없어요.</p> : null}
                      {attractions.length > 0 ? (
                        <ul className="trip-collected-list">{attractions.map(collectedStop)}</ul>
                      ) : null}
                      {canEdit ? (
                        <AddPlaceControl
                          open={addingDay === day}
                          locationBiasQuery={trip.input.prefecture}
                          disabled={actionPending}
                          onOpen={() => setAddingDay(day)}
                          onClose={() => setAddingDay(null)}
                          onSelectPlace={(selection) => addSelectedPlace(day, selection)}
                        />
                      ) : null}
                      {foods.length > 0 ? (
                        <section className="trip-collected-group" aria-label={`${day}일차 식당·카페`}>
                          <CollectedHead kind="restaurant" title="식당·카페" count={foods.length} />
                          <p className="trip-collected-help">
                            관광지의 '주변 식당'·'주변 카페'로 넣은 곳이 모여요.
                            <br />
                            {/* AI 계획은 동선을 늘 AI가 짜므로 식당이 끼니로 들어가는 것을 알린다 */}
                            {manual
                              ? "동선에서는 가장 가까운 관광지 옆에 놓여요."
                              : "식당은 AI가 그날 끼니로 넣고, 카페·바는 들를 곳으로 넣어요."}
                          </p>
                          <ul className="trip-collected-list">{foods.map(collectedStop)}</ul>
                        </section>
                      ) : null}
                    </>
                  )}
                </TripDaySection>
              );
            })}
            {canEdit && manual ? (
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
            <div className={`trip-place-notice ${notice.kind === "added" ? "" : "has-action"}`.trim()} role="status">
              {notice.kind === "added" ? (
                <Check aria-hidden="true" />
              ) : notice.kind === "removed" ? (
                <Trash2 aria-hidden="true" />
              ) : notice.kind === "unsaved" ? (
                <HeartOff aria-hidden="true" />
              ) : (
                <BedDouble aria-hidden="true" />
              )}
              <p>{notice.text}</p>
              {noticeButton ? (
                <button type="button" className="trip-place-notice-action" onClick={noticeButton.run}>
                  {noticeButton.label}
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      }
      drawers={
        canEdit ? (
          <>
            {pickers.drawers}
            {restaurantPicker.drawer}
            {aiOpen ? (
              <ManualAiDialog
                tripId={trip.id}
                places={draft}
                tripDates={tripDates}
                settings={aiSettings}
                onSettingsChange={setAiSettings}
                pending={actionPending}
                onClose={() => setAiOpen(false)}
                onCreate={createAiRoutes}
                onFix={fixAiProblem}
              />
            ) : null}
          </>
        ) : null
      }
      map={
        <GooglePlanMap
          points={mapPoints}
          fallbackQuery={mapFallbackQuery(trip.input.prefecture)}
          routeFitRequestId={mapFitRequestId}
          highlightedPlaceId={openStops.highlightedPlaceId}
          itineraryDayOptions={placeDays.map((placeDay) => ({ dayIndex: placeDay, label: `${placeDay}일차` }))}
          // 장소 페이지는 순서를 정하지 않아 관광지 핀에 번호 대신 흰 점을 찍는다
          numberedAttractions={false}
          // 지도에서 장소를 눌러 "N일차에 추가"할 수 있다(고칠 수 있을 때만)
          onAddPlaceToDayFromMap={canEdit && !actionPending ? addSelectedPlace : undefined}
          {...pickers.mapProps}
          // 식당 창을 연 동안은 지도에서 누른 장소를 "식당으로 넣기"로 고른다
          {...restaurantPicker.mapProps}
        />
      }
    />
  );
}
