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

// 지도 검색 핀의 파란색(검색창·담는 버튼과 같은 색). 우리 식당은 이 색 테두리의 음식 그림으로 찍는다
export const SEARCH_PIN_COLOR = "#2760e2";

// 지도 검색으로 찾은 곳의 핀: 기본 관광지 핀과 같은 모양의 흰 바탕에 파란 테두리를 둘러, 속이 찬 일정 핀과 구분한다.
// 고른 곳(picked)은 파랗게 채운다. 숫자 대신 가운데에 점을 찍고, 굵은 테두리가 잘리지 않게 그림 둘레를 조금 넓힌다
export function createSearchPinIcon(size: number, picked: boolean): google.maps.Icon {
  const [fill, line, lineWidth] = picked ? [SEARCH_PIN_COLOR, "#ffffff", 2] : ["#ffffff", SEARCH_PIN_COLOR, 3];
  const svg = markerBaseSvg
    .replace(/viewBox="[^"]*"/, 'viewBox="-1 -1.4 36 48.7"')
    .replace(/fill="[^"]*"/, `fill="${fill}"`)
    .replace(/stroke="[^"]*"/, `stroke="${line}"`)
    .replace(/stroke-width="[^"]*"/, `stroke-width="${lineWidth}"`)
    .replace("</svg>", `<circle cx="17" cy="17" r="5.4" fill="${line}"/></svg>`);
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
