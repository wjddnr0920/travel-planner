import type { PlanRoutePoint } from "../../types";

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
}

export interface GooglePlanMapProps {
  points: PlanRoutePoint[];
  fallbackQuery: string;
  routeFitRequestId?: number;
  airportDirectoryPoints?: AirportDirectoryMapPoint[];
  showAirportDirectory?: boolean;
  focusedAirport?: AirportDirectoryFocusRequest | null;
  selectedHotelPoints?: SelectedHotelMapPoint[];
  focusedHotel?: FocusedHotelRequest | null;
  itineraryDayOptions?: MapItineraryDayOption[];
  onAddPlaceToDayFromMap?: (dayIndex: number, place: MapPlaceSelection) => void;
  onSelectAirportFromMap?: (airportCode: string) => void;
}

export type RequiredPadding = { top: number; right: number; bottom: number; left: number };
