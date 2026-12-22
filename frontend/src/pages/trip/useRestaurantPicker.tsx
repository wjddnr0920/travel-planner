import { type ReactNode, useEffect, useMemo, useState } from "react";

import { listRestaurantCandidates, type RestaurantCandidateGroup, type RestaurantCandidateQuery } from "../../api";
import RestaurantPickerDrawer, { type RestaurantSearchStatus } from "../../components/RestaurantPickerDrawer";
import type {
  GooglePlanMapProps,
  MapItineraryDayOption,
  MapPlaceSelection,
  RestaurantCandidateMapPoint,
  RestaurantFocusRequest,
  RestaurantSearchArea
} from "../../components/googlePlanMap/types";
import { toMealRestaurant } from "../../lib/itinerary";
import { sortCandidates, type CandidateSort } from "../../lib/restaurantBrowse";
import { PLACE_LOAD_ERROR, toSelectedPlace } from "../../lib/selectedPlace";
import type { TripMealRestaurant, TripRestaurantCandidate } from "../../types";

// 식당 고르기 창이 처음 여는 반경과 넓힐 수 있는 반경(m). 서버 자동 배정의 반경 단계와 같다
const RADIUS_OPTIONS_M = [1000, 2000, 3000] as const;

// 고른 곳을 넣는 한 가지 방법(예: 점심 바꾸기). 지도에서 고른 곳이면 Google 장소 종류(mapTypes)를,
// 목록에서 고른 DB 음식점이면 null을 함께 받는다. 넣을 수 없으면 그 이유를 돌려주고 창을 닫지 않는다
export interface RestaurantPickAction {
  label: string;
  onPick: (restaurant: TripMealRestaurant, mapTypes: string[] | null) => string | null;
}

// 식당 고르기 창을 여는 쪽이 정하는 내용(점심·저녁의 식당 바꾸기, 관광지 주변 식당·카페 넣기)
interface RestaurantPickRequest {
  // 후보 묶음: 식사 후보(식당 바꾸기), 주변 식당(바 포함), 주변 카페
  group: RestaurantCandidateGroup;
  title: string;
  // 안내 첫 줄의 찾는 중심 장소 이름("OO 근처")
  near: string;
  // 안내 둘째 줄(예: "지금 점심 OO · 저녁 OO", "지금 식당 OO")
  note: ReactNode;
  // 목록에서 고른 곳을 넣는 방법. 고른 곳의 종류(바는 끼니가 아니다)에 따라 다르다
  actionsFor: (restaurant: TripMealRestaurant) => RestaurantPickAction[];
  // 지도에서 고른 곳(DB에 없어 종류를 모른다)을 넣는 방법. 지도 장소 정보창의 메뉴가 된다
  mapActions: RestaurantPickAction[];
  // 찾는 중심(식사 기준 장소나 관광지)
  center: { latitude: number; longitude: number };
  // 그날 영업시간을 볼 날짜. 날짜를 정하지 않은 직접 일정이면 null
  travelDate: string | null;
  // 식사 시작 시각과 소요 시간. 주면 식당을 식사 판정별로 묶는다
  meal: { start: string; minutes: number } | null;
  currentRestaurant: TripMealRestaurant | null;
  // 같은 여행에 이미 쓴 식당(Google Place ID → "1일차 저녁", "2일차")
  usedBy: Map<string, string>;
}

// 식당 고르기 창과 지도 연동. 창을 연 동안 지도에 찾는 반경과 후보 식당을 찍고, 목록 카드에 마우스를 올리면 그 핀에 이름표를 띄운다.
// 지도 장소 정보창의 메뉴로 목록에 없는 식당(DB에 없는 곳)을 직접 고르게 한다.
// 이 여행에 찜한 식당(savedIds)은 창 맨 위 묶음에 먼저 보여 준다
export function useRestaurantPicker(savedIds: ReadonlySet<string>) {
  // 창을 닫는 동안에도 내용을 보여 주도록 마지막으로 연 요청을 남긴다
  const [request, setRequest] = useState<RestaurantPickRequest | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [radiusM, setRadiusM] = useState<number>(RADIUS_OPTIONS_M[0]);
  const [candidates, setCandidates] = useState<TripRestaurantCandidate[]>([]);
  // 종류 칩으로 고른 음식 종류들. 비어 있으면 전체
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [sort, setSort] = useState<CandidateSort>("distance");
  const [status, setStatus] = useState<RestaurantSearchStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // 후보를 불러오지 못해 다시 불러올 때마다 늘린다
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<RestaurantFocusRequest | null>(null);
  // 목록에서 마우스를 올린 후보. 지도에서 그 핀을 맨 위로 올리고 이름표를 띄운다
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  // 창을 연 요청의 후보 조회 조건. 값이 같으면 다시 조회하지 않는다
  const query = useMemo<RestaurantCandidateQuery | null>(
    () =>
      isOpen && request
        ? {
            latitude: request.center.latitude,
            longitude: request.center.longitude,
            radiusM,
            group: request.group,
            travelDate: request.travelDate,
            meal: request.meal
          }
        : null,
    [isOpen, request, radiusM]
  );

  useEffect(() => {
    if (!query) {
      return;
    }
    const controller = new AbortController();
    setStatus("loading");
    setErrorMessage(null);
    setCandidates([]);
    listRestaurantCandidates(query, controller.signal)
      .then((items) => {
        setCandidates(items);
        // 반경을 바꿔도 고른 종류는 그대로 두고, 새 반경에 없는 종류만 뺀다(다 빠지면 전체)
        setSelectedCategories((previous) =>
          previous.filter((category) => items.some((item) => item.restaurant.category === category))
        );
        setStatus("done");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setErrorMessage(error instanceof Error ? error.message : "주변 식당을 불러오지 못했어요.");
        setStatus("error");
      });
    return () => controller.abort();
  }, [query, attempt]);

  // 고른 종류들의 후보. 목록과 지도에 이 후보만 보여 준다
  const filteredCandidates = useMemo(
    () =>
      selectedCategories.length === 0
        ? candidates
        : candidates.filter((candidate) => selectedCategories.includes(candidate.restaurant.category)),
    [candidates, selectedCategories]
  );
  // 목록은 고른 정렬로 놓는다. 지도 핀은 순서와 상관없어 정렬을 바꿔도 다시 그리지 않게 거른 후보로 찍는다
  const shownCandidates = useMemo(() => sortCandidates(filteredCandidates, sort), [filteredCandidates, sort]);
  const candidatePoints = useMemo<RestaurantCandidateMapPoint[]>(
    () =>
      filteredCandidates.map((candidate) => ({
        id: candidate.restaurant.restaurant_id,
        name: candidate.restaurant.name,
        lat: candidate.restaurant.latitude,
        lng: candidate.restaurant.longitude,
        category: candidate.restaurant.category,
        // 식사 시각이 없으면 판정 없이 모두 또렷하게 찍는다
        fit: candidate.meal_fit ?? "open"
      })),
    [filteredCandidates]
  );
  const searchArea = useMemo<RestaurantSearchArea | null>(
    () => (query ? { lat: query.latitude, lng: query.longitude, radiusM: query.radiusM } : null),
    [query]
  );
  const poiOptions = useMemo<MapItineraryDayOption[]>(
    () => (request?.mapActions ?? []).map(({ label }, index) => ({ dayIndex: index, label })),
    [request]
  );

  function open(nextRequest: RestaurantPickRequest) {
    setRequest(nextRequest);
    setIsOpen(true);
    setRadiusM(RADIUS_OPTIONS_M[0]);
    setSelectedCategories([]);
    setSort("distance");
    setSelectedId(null);
    setFocusRequest(null);
    setHoveredId(null);
    setPickError(null);
  }

  // 종류를 고르면, 고른 식당이 고른 종류들에 없으면 목록과 지도에서 사라지니 고르기를 푼다
  function changeCategories(nextCategories: string[]) {
    setSelectedCategories(nextCategories);
    const selected = candidates.find((candidate) => candidate.restaurant.restaurant_id === selectedId);
    if (nextCategories.length > 0 && selected && !nextCategories.includes(selected.restaurant.category)) {
      setSelectedId(null);
    }
  }

  function close() {
    setIsOpen(false);
  }

  function pick(action: RestaurantPickAction, restaurant: TripMealRestaurant, mapTypes: string[] | null) {
    const reason = action.onPick(restaurant, mapTypes);
    if (reason !== null) {
      setPickError(reason);
      return;
    }
    close();
  }

  // 목록에서 고른 식당을 지도에서 보여 준다
  function selectFromList(restaurantId: string) {
    setSelectedId(restaurantId);
    setFocusRequest((previous) => ({ id: restaurantId, requestId: (previous?.requestId ?? 0) + 1 }));
  }

  function confirm({ restaurant }: TripRestaurantCandidate, index: number) {
    pick(request!.actionsFor(restaurant)[index], {
      restaurant_id: restaurant.restaurant_id,
      google_place_id: restaurant.google_place_id,
      name: restaurant.name,
      latitude: restaurant.latitude,
      longitude: restaurant.longitude,
      address: restaurant.address,
      category: restaurant.category
    }, null);
  }

  // 지도에서 누른 장소를 고른다. DB에 없는 곳이라 영업시간과 음식 종류는 모르고, Google 장소 종류를 함께 넘긴다
  function pickFromMap(index: number, place: MapPlaceSelection) {
    const selected = toSelectedPlace(place);
    if (!selected) {
      setPickError(PLACE_LOAD_ERROR);
      return;
    }
    pick(request!.mapActions[index], toMealRestaurant(selected), place.types ?? []);
  }

  const mapProps: Partial<GooglePlanMapProps> = isOpen
    ? {
        restaurantCandidatePoints: candidatePoints,
        restaurantSearchArea: searchArea,
        focusedRestaurant: focusRequest,
        hoveredRestaurantId: hoveredId,
        onSelectRestaurantFromMap: setSelectedId,
        itineraryDayOptions: poiOptions,
        onAddPlaceToDayFromMap: pickFromMap,
        // 식당을 고르는 동안은 지도에서 숙소·공항을 정하지 않는다
        anchorPicks: undefined
      }
    : {};

  const drawer = request ? (
    <RestaurantPickerDrawer
      open={isOpen}
      target={request.group === "cafe" ? "cafe" : "restaurant"}
      title={request.title}
      near={request.near}
      note={request.note}
      confirmLabels={({ restaurant }) => request.actionsFor(restaurant).map(({ label }) => label)}
      mapPickLabels={request.mapActions.map(({ label }) => label)}
      groupByMealFit={request.meal !== null}
      travelDateKnown={request.travelDate !== null}
      currentRestaurant={request.currentRestaurant}
      radiusM={radiusM}
      radiusOptions={RADIUS_OPTIONS_M}
      status={status}
      errorMessage={errorMessage}
      candidates={candidates}
      shownCandidates={shownCandidates}
      selectedCategories={selectedCategories}
      sort={sort}
      usedBy={request.usedBy}
      savedIds={savedIds}
      selectedId={selectedId}
      pickError={pickError}
      onReload={() => setAttempt((count) => count + 1)}
      onRadiusChange={(nextRadiusM) => {
        setRadiusM(nextRadiusM);
        setSelectedId(null);
      }}
      onCategoriesChange={changeCategories}
      onSortChange={setSort}
      onSelect={selectFromList}
      onHover={setHoveredId}
      onConfirm={confirm}
      onClose={close}
    />
  ) : null;

  // 창이 열려 있는지(일정 지도의 식당 보기는 창이 열린 동안 숨는다)
  return { open, close, isOpen, drawer, mapProps };
}
