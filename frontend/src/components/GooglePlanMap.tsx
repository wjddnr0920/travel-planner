import { useMemo, useRef, useState } from "react";

import { normalizeAirportDirectoryPoints, normalizePlaces } from "./googlePlanMap/normalizers";
import type {
  GooglePlanMapProps,
  ItineraryFoodBadge,
  MapRestaurantPoint,
  RestaurantCandidateMapPoint
} from "./googlePlanMap/types";
import { useGooglePlanMapEngine } from "./googlePlanMap/useGooglePlanMapEngine";

// 식당 고르기 창을 열지 않았을 때의 후보(매번 새 배열을 만들면 지도가 마커를 다시 그린다)
const NO_RESTAURANT_CANDIDATES: RestaurantCandidateMapPoint[] = [];
// 식당 보기를 끈 지도(일정 화면 밖의 지도도)의 겹쳐 찍는 식당과 일정 식당 표시
const NO_OVERLAY_RESTAURANTS: MapRestaurantPoint[] = [];
const NO_ITINERARY_FOOD_BADGES: ItineraryFoodBadge[] = [];

export default function GooglePlanMap({
  points,
  fallbackQuery,
  routeFitRequestId = 0,
  highlightedPlaceId = null,
  airportDirectoryPoints = [],
  showAirportDirectory = false,
  focusedAirport = null,
  selectedHotelPoints,
  focusedHotel = null,
  itineraryDayOptions = [],
  onAddPlaceToDayFromMap,
  anchorPicks,
  onSelectAirportFromMap,
  restaurantCandidatePoints = NO_RESTAURANT_CANDIDATES,
  restaurantSearchArea = null,
  focusedRestaurant = null,
  hoveredRestaurantId = null,
  onSelectRestaurantFromMap,
  overlayRestaurants = NO_OVERLAY_RESTAURANTS,
  selectedOverlayRestaurantId = null,
  onSelectOverlayRestaurant,
  itineraryFoodBadges = NO_ITINERARY_FOOD_BADGES,
  onViewportChange,
  onMapReady
}: GooglePlanMapProps) {
  const mapRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
  const normalizedPoints = useMemo(() => normalizePlaces(points), [points]);
  const normalizedAirportDirectoryPoints = useMemo(
    () => normalizeAirportDirectoryPoints(airportDirectoryPoints),
    [airportDirectoryPoints]
  );

  const normalizedSelectedHotelPoints = useMemo(() => {
    const out: Array<{ placeId: string; placeName: string; lat: number; lng: number }> = [];
    const seenPlaceIds = new Set<string>();

    for (const hotelPoint of selectedHotelPoints ?? []) {
      const placeId = hotelPoint.placeId.trim();
      const placeName = hotelPoint.placeName.trim();
      if (!placeId || !placeName || !Number.isFinite(hotelPoint.lat) || !Number.isFinite(hotelPoint.lng)) {
        continue;
      }
      if (seenPlaceIds.has(placeId)) {
        continue;
      }
      seenPlaceIds.add(placeId);
      out.push({
        placeId,
        placeName,
        lat: hotelPoint.lat,
        lng: hotelPoint.lng
      });
    }

    return out;
  }, [selectedHotelPoints]);

  const normalizedFocusedHotel = useMemo(() => {
    if (!focusedHotel) {
      return null;
    }
    const placeId = focusedHotel.placeId.trim();
    const placeName = focusedHotel.placeName.trim();
    if (!placeId || !placeName || !Number.isFinite(focusedHotel.lat) || !Number.isFinite(focusedHotel.lng)) {
      return null;
    }
    return {
      requestId: focusedHotel.requestId,
      placeId,
      placeName,
      lat: focusedHotel.lat,
      lng: focusedHotel.lng
    };
  }, [focusedHotel]);

  useGooglePlanMapEngine({
    mapRef,
    apiKey,
    points: normalizedPoints,
    fallbackQuery,
    routeFitRequestId,
    highlightedPlaceId,
    airportDirectoryPoints: normalizedAirportDirectoryPoints,
    showAirportDirectory,
    focusedAirport,
    selectedHotelPoints: normalizedSelectedHotelPoints,
    focusedHotel: normalizedFocusedHotel,
    itineraryDayOptions,
    onAddPlaceToDayFromMap,
    anchorPicks,
    onSelectAirportFromMap,
    restaurantCandidatePoints,
    restaurantSearchArea,
    focusedRestaurant,
    hoveredRestaurantId,
    onSelectRestaurantFromMap,
    overlayRestaurants,
    selectedOverlayRestaurantId,
    onSelectOverlayRestaurant,
    itineraryFoodBadges,
    onViewportChange,
    onMapReady,
    setError
  });

  return (
    <div className="map-canvas-wrap">
      <div ref={mapRef} className="map-canvas" />
      {error ? <div className="map-fallback">{error}</div> : null}
    </div>
  );
}
