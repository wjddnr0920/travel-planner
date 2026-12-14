import type { PlanRoutePoint } from "../../types";

export interface AirportDirectoryMapPoint {
  id: string;
  code: string;
  name: string;
  // 구글 장소 ID. 공항 핀을 누르면 다른 핀처럼 장소 카드를 띄운다
  placeId: string;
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
  // Google 장소 종류 목록과 그중 대표 종류(먹고 마시는 곳을 나눈다). 이미 찍힌 마커를 다시 고르면 없다
  types?: string[];
  primaryType?: string;
}

// 식당 고르기 창을 연 동안 지도에 찍는 후보 식당. 영업시간 미확인·그 시간에 영업 안 함은 흐리게 찍는다
export interface RestaurantCandidateMapPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  // 음식 종류(지도에 찍는 그림)
  category: string;
  fit: "open" | "unknown" | "closed";
}

// 식당 고르기 창의 검색 반경(식사 기준 장소 중심)
export interface RestaurantSearchArea {
  lat: number;
  lng: number;
  radiusM: number;
}

// 목록에서 고른 후보 식당을 지도에서 보여 주는 요청
export interface RestaurantFocusRequest {
  id: string;
  requestId: number;
}

export interface GooglePlanMapProps {
  points: PlanRoutePoint[];
  fallbackQuery: string;
  routeFitRequestId?: number;
  // 목록에서 고른 장소(Google 장소 ID). 그 핀을 키우고 이름표를 띄워 둔다
  highlightedPlaceId?: string | null;
  // 관광지 핀에 방문 순서 번호를 붙인다. 순서가 없는 장소 페이지는 false로 번호 대신 흰 점을 찍는다
  numberedAttractions?: boolean;
  airportDirectoryPoints?: AirportDirectoryMapPoint[];
  showAirportDirectory?: boolean;
  focusedAirport?: AirportDirectoryFocusRequest | null;
  selectedHotelPoints?: SelectedHotelMapPoint[];
  focusedHotel?: FocusedHotelRequest | null;
  // 지도 장소 정보창의 "일정에 담기" 메뉴 항목(일차에 넣기, 식사 식당으로 고르기 등)과 고른 항목 처리
  itineraryDayOptions?: MapItineraryDayOption[];
  onAddPlaceToDayFromMap?: (dayIndex: number, place: MapPlaceSelection) => void;
  onSelectAirportFromMap?: (airportCode: string) => void;
  restaurantCandidatePoints?: RestaurantCandidateMapPoint[];
  restaurantSearchArea?: RestaurantSearchArea | null;
  focusedRestaurant?: RestaurantFocusRequest | null;
  // 식당 고르기 창 목록에서 마우스를 올린 후보 식당. 그 마커를 맨 위로 올리고 이름표를 띄운다
  hoveredRestaurantId?: string | null;
  onSelectRestaurantFromMap?: (restaurantId: string) => void;
}

export type RequiredPadding = { top: number; right: number; bottom: number; left: number };
