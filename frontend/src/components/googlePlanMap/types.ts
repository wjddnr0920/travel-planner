import type { PlanRoutePoint, SelectedPlace } from "../../types";
import type { AirportSelectionTarget } from "../AirportPickerDrawer";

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
  // 담을 날이 이미 정해져 있으면(일정의 [+ 장소 추가]) 메뉴를 펼치지 않고 이 이름의 버튼으로 바로 담는다
  direct?: boolean;
}

// 지도에서 고른 호텔을 숙소로, 공항을 입국·출국 공항으로 정하는 데 쓰는 것
export interface MapAnchorPicks {
  // 지금 숙소와 입국·출국 공항의 장소 ID. 정하지 않았으면 null
  hotelId: string | null;
  arrivalId: string | null;
  departureId: string | null;
  // 우리 공항 목록(구글 장소 ID로 찾는다)
  airports: ReadonlyMap<string, SelectedPlace>;
  onPickHotel: (place: MapPlaceSelection) => void;
  onPickAirport: (airport: SelectedPlace, targets: AirportSelectionTarget[]) => void;
}

// 다 만들어진 지도와, 지도에서 핀이나 장소를 누르면 뜨는 카드. 지도 위의 장소 검색이 쓴다
export interface MapReady {
  map: google.maps.Map;
  card: google.maps.InfoWindow;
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

// 식당 보기를 켰을 때 일정 지도에 겹쳐 찍는 식당
export interface MapRestaurantPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  // 음식 종류(지도에 찍는 그림)
  category: string;
}

// 식당 보기를 켰을 때 그날 일정의 식당(점심·저녁, 카페·바)에 붙이는 표시. 겹쳐 찍은 식당과 구분한다
export interface ItineraryFoodBadge {
  // 이름표 글(점심, 저녁, 카페, 바)
  label: string;
  lat: number;
  lng: number;
}

export interface GooglePlanMapProps {
  points: PlanRoutePoint[];
  fallbackQuery: string;
  routeFitRequestId?: number;
  // 목록에서 고른 장소(Google 장소 ID). 그 핀을 키우고 이름표를 띄워 둔다
  highlightedPlaceId?: string | null;
  airportDirectoryPoints?: AirportDirectoryMapPoint[];
  showAirportDirectory?: boolean;
  focusedAirport?: AirportDirectoryFocusRequest | null;
  selectedHotelPoints?: SelectedHotelMapPoint[];
  focusedHotel?: FocusedHotelRequest | null;
  // 지도 장소 정보창의 "일정에 담기" 메뉴 항목(일차에 넣기, 식사 식당으로 고르기 등)과 고른 항목 처리
  itineraryDayOptions?: MapItineraryDayOption[];
  // asVisit: 카드에 숙소로 정하는 버튼이 따로 있는 호텔이라, 숙소가 비어 있어도 그날 들를 곳으로 담는다
  onAddPlaceToDayFromMap?: (dayIndex: number, place: MapPlaceSelection, asVisit: boolean) => void;
  // 일정을 고칠 수 있을 때만 있다
  anchorPicks?: MapAnchorPicks;
  onSelectAirportFromMap?: (airportCode: string) => void;
  restaurantCandidatePoints?: RestaurantCandidateMapPoint[];
  restaurantSearchArea?: RestaurantSearchArea | null;
  focusedRestaurant?: RestaurantFocusRequest | null;
  // 식당 고르기 창 목록에서 마우스를 올린 후보 식당. 그 마커를 맨 위로 올리고 이름표를 띄운다
  hoveredRestaurantId?: string | null;
  onSelectRestaurantFromMap?: (restaurantId: string) => void;
  // 식당 보기로 겹쳐 찍는 식당(끄면 빈 목록)과 누른 식당, 식당을 눌렀을 때
  overlayRestaurants?: MapRestaurantPoint[];
  selectedOverlayRestaurantId?: string | null;
  onSelectOverlayRestaurant?: (restaurantId: string) => void;
  // 식당 보기를 켰을 때 그날 일정의 식당 자리(끄면 빈 목록)
  itineraryFoodBadges?: ItineraryFoodBadge[];
  // 지도 이동이 멈출 때마다 왼쪽 사이드바에 가리지 않고 보이는 곳의 범위를 알린다
  onViewportChange?: (area: google.maps.LatLngBoundsLiteral) => void;
  // 지도를 다 만들면 알리고, 지도를 치우면 null을 알린다
  onMapReady?: (ready: MapReady | null) => void;
}

export type RequiredPadding = { top: number; right: number; bottom: number; left: number };
