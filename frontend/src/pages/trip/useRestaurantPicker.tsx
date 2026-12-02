import { useEffect, useMemo, useState } from "react";

import { listMealRestaurantCandidates, type MealRestaurantQuery } from "../../api";
import RestaurantPickerDrawer, { type RestaurantSearchStatus } from "../../components/RestaurantPickerDrawer";
import type {
  GooglePlanMapProps,
  MapItineraryDayOption,
  MapPlaceSelection,
  RestaurantCandidateMapPoint,
  RestaurantFocusRequest,
  RestaurantSearchArea
} from "../../components/googlePlanMap/types";
import { PLACE_LOAD_ERROR, toSelectedPlace } from "../../lib/selectedPlace";
import type { TripMealRestaurant, TripRestaurantCandidate, TripRoutesResult, TripSelectedMeal } from "../../types";

// 식당 고르기 창이 처음 여는 반경과 넓힐 수 있는 반경(m). 서버 자동 배정의 반경 단계와 같다
const RADIUS_OPTIONS_M = [1000, 2000, 3000] as const;

const MEAL_LABELS = { lunch: "점심", dinner: "저녁" } as const;

export interface RestaurantPickTarget {
  day: number;
  mealType: TripSelectedMeal["meal_type"];
}

interface UseRestaurantPickerParams {
  // 동선 편집본. 고를 식사의 기준 장소와 같은 여행의 다른 식사를 본다
  routes: TripRoutesResult;
  onPick: (target: RestaurantPickTarget, restaurant: TripMealRestaurant) => void;
}

// 고를 식사와 그 기준 장소. 창은 편집할 수 있는 식사에서만 연다
function pickContext(routes: TripRoutesResult, target: RestaurantPickTarget) {
  const plan = routes.assigned_daily_plans.find((item) => item.daily_input.day === target.day)!;
  const meal = plan.selected_meals.find((item) => item.meal_type === target.mealType)!;
  const { start, stops, end } = plan.daily_input;
  const anchor = [start, ...stops, end].find((place) => place.place_id === meal.anchor_place_id)!;
  return { plan, meal, anchor };
}

// 같은 여행의 다른 식사에 쓴 식당(Google Place ID → "1일차 저녁")
function usedRestaurants(routes: TripRoutesResult, target: RestaurantPickTarget): Map<string, string> {
  const used = new Map<string, string>();
  for (const plan of routes.assigned_daily_plans) {
    for (const meal of plan.selected_meals) {
      const isTarget = plan.daily_input.day === target.day && meal.meal_type === target.mealType;
      if (meal.selected && !isTarget) {
        used.set(meal.selected.restaurant.google_place_id, `${plan.daily_input.day}일차 ${MEAL_LABELS[meal.meal_type]}`);
      }
    }
  }
  return used;
}

// 식사의 식당 고르기 창과 지도 연동. 창을 연 동안 지도에 검색 반경과 후보 식당을 찍고,
// 지도 장소 정보창의 메뉴로 목록에 없는 식당(DB에 없는 곳)을 직접 고르게 한다
export function useRestaurantPicker({ routes, onPick }: UseRestaurantPickerParams) {
  const [target, setTarget] = useState<RestaurantPickTarget | null>(null);
  // 창이 닫히는 동안에도 내용을 보여 주도록 마지막으로 연 식사를 남긴다
  const [shownTarget, setShownTarget] = useState<RestaurantPickTarget | null>(null);
  const [radiusM, setRadiusM] = useState<number>(RADIUS_OPTIONS_M[0]);
  const [candidates, setCandidates] = useState<TripRestaurantCandidate[]>([]);
  const [status, setStatus] = useState<RestaurantSearchStatus>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<RestaurantFocusRequest | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);

  const context = shownTarget ? pickContext(routes, shownTarget) : null;
  const isOpen = target !== null;
  const latitude = context?.anchor.latitude;
  const longitude = context?.anchor.longitude;
  const travelDate = context?.plan.daily_input.travel_date;
  const mealStart = context?.meal.estimated_start_time;
  const mealMinutes = context?.meal.duration_minutes;

  // 창을 연 식사의 후보 조회 조건. 값이 같으면 다시 조회하지 않는다
  const query = useMemo<MealRestaurantQuery | null>(
    () =>
      isOpen &&
      latitude !== undefined &&
      longitude !== undefined &&
      travelDate !== undefined &&
      mealStart !== undefined &&
      mealMinutes !== undefined
        ? { latitude, longitude, radiusM, travelDate, mealStart, mealMinutes }
        : null,
    [isOpen, latitude, longitude, radiusM, travelDate, mealStart, mealMinutes]
  );

  useEffect(() => {
    if (!query) {
      return;
    }
    const controller = new AbortController();
    setStatus("loading");
    setErrorMessage(null);
    setCandidates([]);
    listMealRestaurantCandidates(query, controller.signal)
      .then((items) => {
        setCandidates(items);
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
  }, [query]);

  const candidatePoints = useMemo<RestaurantCandidateMapPoint[]>(
    () =>
      candidates.map((candidate) => ({
        id: candidate.restaurant.restaurant_id,
        name: candidate.restaurant.name,
        lat: candidate.restaurant.latitude,
        lng: candidate.restaurant.longitude,
        fit: candidate.meal_fit
      })),
    [candidates]
  );
  const searchArea = useMemo<RestaurantSearchArea | null>(
    () => (query ? { lat: query.latitude, lng: query.longitude, radiusM: query.radiusM } : null),
    [query]
  );
  const mealLabel = shownTarget ? MEAL_LABELS[shownTarget.mealType] : "";
  const poiOptions = useMemo<MapItineraryDayOption[]>(() => [{ dayIndex: 0, label: `${mealLabel} 식당으로 고르기` }], [mealLabel]);

  function open(nextTarget: RestaurantPickTarget) {
    setTarget(nextTarget);
    setShownTarget(nextTarget);
    setRadiusM(RADIUS_OPTIONS_M[0]);
    setSelectedId(null);
    setFocusRequest(null);
    setPickError(null);
  }

  function close() {
    setTarget(null);
  }

  function pick(restaurant: TripMealRestaurant) {
    onPick(target!, restaurant);
    close();
  }

  // 목록에서 고른 식당을 지도에서 보여 준다
  function selectFromList(restaurantId: string) {
    setSelectedId(restaurantId);
    setFocusRequest((previous) => ({ id: restaurantId, requestId: (previous?.requestId ?? 0) + 1 }));
  }

  function confirm(candidate: TripRestaurantCandidate) {
    const { restaurant } = candidate;
    pick({
      restaurant_id: restaurant.restaurant_id,
      google_place_id: restaurant.google_place_id,
      name: restaurant.name,
      latitude: restaurant.latitude,
      longitude: restaurant.longitude,
      address: restaurant.address
    });
  }

  // 지도에서 누른 장소를 식당으로 고른다. DB에 없는 식당이라 영업시간은 모른다
  function pickFromMap(_: number, place: MapPlaceSelection) {
    const selected = toSelectedPlace(place);
    if (!selected) {
      setPickError(PLACE_LOAD_ERROR);
      return;
    }
    pick({
      restaurant_id: null,
      google_place_id: selected.place_id,
      name: selected.place_name,
      latitude: selected.latitude,
      longitude: selected.longitude,
      address: selected.address
    });
  }

  const mapProps: Partial<GooglePlanMapProps> = isOpen
    ? {
        restaurantCandidatePoints: candidatePoints,
        restaurantSearchArea: searchArea,
        focusedRestaurant: focusRequest,
        onSelectRestaurantFromMap: setSelectedId,
        itineraryDayOptions: poiOptions,
        onAddPlaceToDayFromMap: pickFromMap
      }
    : {};

  const drawer =
    shownTarget && context ? (
      <RestaurantPickerDrawer
        open={isOpen}
        title={`${shownTarget.day}일차 ${mealLabel} 식당 고르기`}
        mealLabel={mealLabel}
        anchorName={context.anchor.place_name}
        currentRestaurant={context.meal.selected?.restaurant ?? null}
        radiusM={radiusM}
        radiusOptions={RADIUS_OPTIONS_M}
        status={status}
        errorMessage={errorMessage}
        candidates={candidates}
        usedBy={usedRestaurants(routes, shownTarget)}
        selectedId={selectedId}
        pickError={pickError}
        onRadiusChange={(nextRadiusM) => {
          setRadiusM(nextRadiusM);
          setSelectedId(null);
        }}
        onSelect={selectFromList}
        onConfirm={confirm}
        onClose={close}
      />
    ) : null;

  return { open, drawer, mapProps };
}
