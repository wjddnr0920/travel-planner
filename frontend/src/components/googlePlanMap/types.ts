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

export interface MapItineraryDayOption {
  dayIndex: number;
  label: string;
}

export interface MapPlaceSelection {
  placeName: string;
  placeId: string;
  lat?: number;
  lng?: number;
  address?: string;
  imageUrl?: string | null;
}

export interface GooglePlanMapProps {
  points: PlanRoutePoint[];
  fallbackQuery: string;
  routeFitRequestId?: number;
  airportDirectoryPoints?: AirportDirectoryMapPoint[];
  showAirportDirectory?: boolean;
  focusedAirport?: AirportDirectoryFocusRequest | null;
  selectedHotelPoint?: SelectedHotelMapPoint | null;
  selectedHotelPoints?: SelectedHotelMapPoint[];
  focusedHotel?: FocusedHotelRequest | null;
  showSearchPanel?: boolean;
  showMapPlaceSearch?: boolean;
  searchRequestId?: number;
  focusedCommunityPlace?: FocusedCommunityPlaceRequest | null;
  itineraryDayOptions?: MapItineraryDayOption[];
  onSearchStatusChange?: (status: string | null) => void;
  onHasSearchedPlacesChange?: (hasSearchedPlaces: boolean) => void;
  onSearchedPlacesChange?: (places: CommunityPlaceMarker[]) => void;
  onActivePlaceIdChange?: (placeId: string | null) => void;
  onAddPlaceToDayFromMap?: (dayIndex: number, place: MapPlaceSelection) => void;
  onSelectMapSearchPlace?: (place: { placeId: string }) => void;
  onSelectAirportFromMap?: (airportCode: string) => void;
}

export type RequiredPadding = { top: number; right: number; bottom: number; left: number };
