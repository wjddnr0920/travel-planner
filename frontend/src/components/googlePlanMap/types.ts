import type { CommunityPlaceMarker, PlanRoutePoint } from "../../types";

export interface AirportDirectoryMapPoint {
  id: string;
  code: string;
  name: string;
  lat: number;
  lng: number;
  recommended?: boolean;
}

export interface AirportDirectoryFocusRequest extends AirportDirectoryMapPoint {
  requestId: number;
}

export interface SelectedHotelMapPoint {
  placeId: string;
  placeName: string;
  lat: number;
  lng: number;
}

export interface FocusedHotelRequest extends SelectedHotelMapPoint {
  requestId: number;
}

export interface FocusedCommunityPlaceRequest {
  requestId: number;
  googlePlaceId: string;
}

export interface GooglePlanMapProps {
  points: PlanRoutePoint[];
  fallbackQuery: string;
  selectedDayIndex: number | null;
  routeFitRequestId?: number;
  airportDirectoryPoints?: AirportDirectoryMapPoint[];
  showAirportDirectory?: boolean;
  focusedAirport?: AirportDirectoryFocusRequest | null;
  selectedHotelPoint?: SelectedHotelMapPoint | null;
  focusedHotel?: FocusedHotelRequest | null;
  showSearchPanel?: boolean;
  showMapPlaceSearch?: boolean;
  searchRequestId?: number;
  focusedCommunityPlace?: FocusedCommunityPlaceRequest | null;
  onSearchStatusChange?: (status: string | null) => void;
  onHasSearchedPlacesChange?: (hasSearchedPlaces: boolean) => void;
  onSearchedPlacesChange?: (places: CommunityPlaceMarker[]) => void;
  onActivePlaceIdChange?: (placeId: string | null) => void;
  onAddPlaceFromMap?: (place: {
    placeName: string;
    placeId: string;
    lat?: number;
    lng?: number;
    imageUrl?: string | null;
  }) => void;
  onSelectMapSearchPlace?: (place: { placeId: string }) => void;
  onSelectHotelFromMap?: (hotel: { placeName: string; placeId: string; lat?: number; lng?: number }) => void;
  onSelectAirportFromMap?: (airportCode: string) => void;
}

export type RequiredPadding = { top: number; right: number; bottom: number; left: number };
