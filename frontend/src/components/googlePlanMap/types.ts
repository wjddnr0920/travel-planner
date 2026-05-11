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
  onAddPlaceFromMap?: (place: { placeName: string; placeId: string; lat?: number; lng?: number }) => void;
  onSelectAirportFromMap?: (airportCode: string) => void;
}

export type RequiredPadding = { top: number; right: number; bottom: number; left: number };
