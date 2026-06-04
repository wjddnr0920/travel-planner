import { useEffect, useMemo, useRef, useState } from "react";

import type { CommunityPlaceMarker } from "../types";
import { normalizeAirportDirectoryPoints, normalizePlaces } from "./googlePlanMap/normalizers";
import type { GooglePlanMapProps } from "./googlePlanMap/types";
import { useGooglePlanMapEngine } from "./googlePlanMap/useGooglePlanMapEngine";
import PlacesUiKitAutocompleteInput from "./PlacesUiKitAutocompleteInput";

export default function GooglePlanMap({
  points,
  fallbackQuery,
  routeFitRequestId = 0,
  airportDirectoryPoints = [],
  showAirportDirectory = false,
  focusedAirport = null,
  selectedHotelPoint = null,
  selectedHotelPoints,
  focusedHotel = null,
  showSearchPanel = true,
  showMapPlaceSearch = true,
  searchRequestId = 0,
  focusedCommunityPlace = null,
  itineraryDayOptions = [],
  onSearchStatusChange,
  onHasSearchedPlacesChange,
  onSearchedPlacesChange,
  onActivePlaceIdChange,
  onAddPlaceToDayFromMap,
  onSelectMapSearchPlace,
  onSelectAirportFromMap
}: GooglePlanMapProps) {
  const mapRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [searchStatus, setSearchStatus] = useState<string | null>(null);
  const [hasSearchedPlaces, setHasSearchedPlaces] = useState(false);
  const [isPlaceListOpen, setIsPlaceListOpen] = useState(true);
  const [searchedPlaces, setSearchedPlaces] = useState<CommunityPlaceMarker[]>([]);
  const [activePlaceId, setActivePlaceId] = useState<string | null>(null);

  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim();
  const normalizedPoints = useMemo(() => normalizePlaces(points), [points]);
  const normalizedAirportDirectoryPoints = useMemo(
    () => normalizeAirportDirectoryPoints(airportDirectoryPoints),
    [airportDirectoryPoints]
  );

  const normalizedSelectedHotelPoints = useMemo(() => {
    const candidates = selectedHotelPoints ?? (selectedHotelPoint ? [selectedHotelPoint] : []);
    const out: Array<{ placeId: string; placeName: string; lat: number; lng: number }> = [];
    const seenPlaceIds = new Set<string>();

    for (const hotelPoint of candidates) {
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
  }, [selectedHotelPoint, selectedHotelPoints]);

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

  const { searchCommunityPlaces, focusCommunityPlace } = useGooglePlanMapEngine({
    mapRef,
    apiKey,
    points: normalizedPoints,
    fallbackQuery,
    routeFitRequestId,
    airportDirectoryPoints: normalizedAirportDirectoryPoints,
    showAirportDirectory,
    focusedAirport,
    selectedHotelPoints: normalizedSelectedHotelPoints,
    focusedHotel: normalizedFocusedHotel,
    itineraryDayOptions,
    onAddPlaceToDayFromMap,
    onSelectAirportFromMap,
    setError,
    setSearchStatus,
    setHasSearchedPlaces,
    setIsPlaceListOpen,
    setSearchedPlaces,
    setActivePlaceId
  });

  const handleFocusPlaceFromList = (googlePlaceId: string) => {
    setActivePlaceId(googlePlaceId);
    focusCommunityPlace(googlePlaceId);
  };

  useEffect(() => {
    onSearchStatusChange?.(searchStatus);
  }, [searchStatus, onSearchStatusChange]);

  useEffect(() => {
    onHasSearchedPlacesChange?.(hasSearchedPlaces);
  }, [hasSearchedPlaces, onHasSearchedPlacesChange]);

  useEffect(() => {
    onSearchedPlacesChange?.(searchedPlaces);
  }, [searchedPlaces, onSearchedPlacesChange]);

  useEffect(() => {
    onActivePlaceIdChange?.(activePlaceId);
  }, [activePlaceId, onActivePlaceIdChange]);

  useEffect(() => {
    if (searchRequestId <= 0) {
      return;
    }
    searchCommunityPlaces();
  }, [searchRequestId, searchCommunityPlaces]);

  useEffect(() => {
    if (!focusedCommunityPlace) {
      return;
    }
    const placeId = focusedCommunityPlace.googlePlaceId.trim();
    if (!placeId) {
      return;
    }
    setActivePlaceId(placeId);
    focusCommunityPlace(placeId);
  }, [focusedCommunityPlace, focusCommunityPlace]);

  return (
    <div className="map-canvas-wrap">
      <div ref={mapRef} className="map-canvas" />
      {showMapPlaceSearch ? (
        <div className="map-place-search-overlay">
          <PlacesUiKitAutocompleteInput
            className="map-place-search-input"
            locationBiasQuery={fallbackQuery}
            onSelectPlace={onSelectMapSearchPlace}
          />
        </div>
      ) : null}
      {showSearchPanel ? (
        <div className="map-search-panel">
          <button type="button" className="map-search-button" onClick={searchCommunityPlaces}>
            식당 검색
          </button>
          {searchStatus ? <p className="map-search-status">{searchStatus}</p> : null}
          {hasSearchedPlaces ? (
            <div className="map-search-results">
              <button
                type="button"
                className="map-search-toggle"
                onClick={() => setIsPlaceListOpen((prev) => !prev)}
                aria-expanded={isPlaceListOpen}
              >
                {isPlaceListOpen
                  ? `식당 목록 감추기 (${searchedPlaces.length})`
                  : `식당 목록 펼치기 (${searchedPlaces.length})`}
              </button>
              {isPlaceListOpen ? (
                searchedPlaces.length > 0 ? (
                  <ul className="map-search-list">
                    {searchedPlaces.map((place) => {
                      const placeLabel = place.label?.trim();
                      return (
                        <li
                          key={place.google_place_id}
                          className={`map-search-list-item${activePlaceId === place.google_place_id ? " is-active" : ""}`}
                        >
                          <button
                            type="button"
                            className="map-search-list-item-button"
                            onClick={() => handleFocusPlaceFromList(place.google_place_id)}
                            aria-label={`${place.display_name} 위치로 이동`}
                          >
                            <div className="map-search-item-head">
                              <strong>{place.display_name}</strong>
                              {placeLabel ? <span>{placeLabel}</span> : null}
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="map-search-empty">검색된 식당이 없습니다.</p>
                )
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {error ? <div className="map-fallback">{error}</div> : null}
    </div>
  );
}
