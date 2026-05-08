import markerAIcon from "../../assets/marker-A.svg";
import markerBaseIcon from "../../assets/marker-base.svg";
import markerHIcon from "../../assets/marker-H.svg";
import markerAirportIcon from "../../assets/marker-airport.svg";
import markerAirportRecommendIcon from "../../assets/marker-airport-recommend.svg";
import restaurantMarkerIcon from "../../assets/marker-restaurant.svg";
import type { PlanRoutePoint } from "../../types";

export function createRestaurantMarkerIcon(size: number): google.maps.Icon {
  const width = size;
  const height = size * (46 / 34);
  return {
    url: restaurantMarkerIcon,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - 1)
  };
}

export function createRouteMarkerIcon(type: PlanRoutePoint["pointType"]): google.maps.Icon {
  const width = 34;
  const height = 46;
  const url = type === "airport" ? markerAIcon : type === "hotel" ? markerHIcon : markerBaseIcon;
  return {
    url,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - 1),
    labelOrigin: new google.maps.Point(width / 2, 18.5)
  };
}

export function createAirportDirectoryMarkerIcon(recommended?: boolean): google.maps.Icon {
  const width = 34;
  const height = 46;
  return {
    url: recommended ? markerAirportRecommendIcon : markerAirportIcon,
    scaledSize: new google.maps.Size(width, height),
    anchor: new google.maps.Point(width / 2, height - 1)
  };
}

