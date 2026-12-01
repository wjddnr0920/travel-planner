import markerAIcon from "../../assets/marker/marker-A.svg";
import markerBaseIcon from "../../assets/marker/marker-base.svg";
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

const RESTAURANT_MARKER_BASE_WIDTH = 34;
const RESTAURANT_MARKER_BASE_HEIGHT = 46;

export function createRestaurantMarkerIcon(size: number): google.maps.Icon {
  const width = size;
  const height = size * (RESTAURANT_MARKER_BASE_HEIGHT / RESTAURANT_MARKER_BASE_WIDTH);
  return {
    url: restaurantMarkerIcon,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - PIN_TIP_OFFSET)
  };
}

export function createRouteMarkerIcon(type: PlanRoutePoint["pointType"], size = ROUTE_MARKER_BASE_WIDTH): google.maps.Icon {
  const width = size;
  const height = size * (ROUTE_MARKER_BASE_HEIGHT / ROUTE_MARKER_BASE_WIDTH);
  const labelOriginY = size * (ROUTE_MARKER_LABEL_ORIGIN_Y / ROUTE_MARKER_BASE_WIDTH);
  const url =
    type === "airport"
      ? markerAIcon
      : type === "hotel"
        ? markerHIcon
        : type === "restaurant"
          ? restaurantMarkerIcon
          : markerBaseIcon;
  return {
    url,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - PIN_TIP_OFFSET),
    labelOrigin: new google.maps.Point(width / 2, labelOriginY)
  };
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
