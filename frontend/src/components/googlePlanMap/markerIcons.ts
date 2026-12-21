import markerAIcon from "../../assets/marker/marker-A.svg";
import markerBaseIcon from "../../assets/marker/marker-base.svg";
import markerBaseSvg from "../../assets/marker/marker-base.svg?raw";
import markerHIcon from "../../assets/marker/marker-H.svg";
import markerAirportIcon from "../../assets/marker/marker-airport.svg";
import markerAirportRecommendIcon from "../../assets/marker/marker-airport-recommend.svg";
import markerHotelIcon from "../../assets/marker/marker-hotel.svg";
import restaurantMarkerIcon from "../../assets/marker/marker-restaurant.svg";
import type { PlanRoutePoint } from "../../types";

const ROUTE_MARKER_BASE_WIDTH = 34;
const ROUTE_MARKER_BASE_HEIGHT = 46;
const ROUTE_MARKER_LABEL_ORIGIN_Y = 18.5;
const PIN_TIP_OFFSET = 1;

// 핀 모양 지도 표시. 핀 끝이 장소 자리이고, 숫자는 핀 머리 가운데에 적는다
function pinIcon(url: string, size: number): google.maps.Icon {
  const width = size;
  const height = size * (ROUTE_MARKER_BASE_HEIGHT / ROUTE_MARKER_BASE_WIDTH);
  const labelOriginY = size * (ROUTE_MARKER_LABEL_ORIGIN_Y / ROUTE_MARKER_BASE_WIDTH);
  return {
    url,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - PIN_TIP_OFFSET),
    labelOrigin: new google.maps.Point(width / 2, labelOriginY)
  };
}

export function createRouteMarkerIcon(type: PlanRoutePoint["pointType"], size = ROUTE_MARKER_BASE_WIDTH): google.maps.Icon {
  const url =
    type === "airport"
      ? markerAIcon
      : type === "hotel"
        ? markerHIcon
        : type === "restaurant"
          ? restaurantMarkerIcon
          : markerBaseIcon;
  return pinIcon(url, size);
}

// 전체 일정 보기의 관광지 핀: 기본 관광지 핀과 같은 모양에 날 색을 채운다
export function createDayPinIcon(color: string, size = ROUTE_MARKER_BASE_WIDTH): google.maps.Icon {
  const svg = markerBaseSvg.replace(/fill="[^"]*"/, `fill="${color}"`);
  return pinIcon(`data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`, size);
}

// 지도 검색으로 찾은 곳의 핀: 기본 관광지 핀과 같은 모양을 어둡게 칠하고, 숫자 대신 가운데에 흰 점을 찍는다
export function createSearchPinIcon(size: number): google.maps.Icon {
  const svg = markerBaseSvg
    .replace(/fill="[^"]*"/, 'fill="#243049"')
    .replace("</svg>", '<circle cx="17" cy="17" r="5.2" fill="#ffffff"/></svg>');
  return pinIcon(`data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`, size);
}

export function createAirportDirectoryMarkerIcon(recommended?: boolean, size = ROUTE_MARKER_BASE_WIDTH): google.maps.Icon {
  const width = size;
  const height = size * (ROUTE_MARKER_BASE_HEIGHT / ROUTE_MARKER_BASE_WIDTH);
  return {
    url: recommended ? markerAirportRecommendIcon : markerAirportIcon,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - PIN_TIP_OFFSET)
  };
}

export function createSelectedHotelMarkerIcon(size = ROUTE_MARKER_BASE_WIDTH): google.maps.Icon {
  const width = size;
  const height = size * (ROUTE_MARKER_BASE_HEIGHT / ROUTE_MARKER_BASE_WIDTH);
  return {
    url: markerHotelIcon,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - PIN_TIP_OFFSET)
  };
}
