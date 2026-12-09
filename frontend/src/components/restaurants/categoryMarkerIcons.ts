import bakeryIcon from "../../assets/marker/food/bakery.svg";
import barIcon from "../../assets/marker/food/bar.svg";
import burgerIcon from "../../assets/marker/food/burger.svg";
import cafeIcon from "../../assets/marker/food/cafe.svg";
import chineseIcon from "../../assets/marker/food/chinese.svg";
import curryIcon from "../../assets/marker/food/curry.svg";
import dessertIcon from "../../assets/marker/food/dessert.svg";
import donburiIcon from "../../assets/marker/food/donburi.svg";
import frenchIcon from "../../assets/marker/food/french.svg";
import italianIcon from "../../assets/marker/food/italian.svg";
import izakayaIcon from "../../assets/marker/food/izakaya.svg";
import katsuIcon from "../../assets/marker/food/katsu.svg";
import koreanIcon from "../../assets/marker/food/korean.svg";
import meatIcon from "../../assets/marker/food/meat.svg";
import okonomiyakiIcon from "../../assets/marker/food/okonomiyaki.svg";
import ramenIcon from "../../assets/marker/food/ramen.svg";
import restaurantIcon from "../../assets/marker/food/restaurant.svg";
import steakIcon from "../../assets/marker/food/steak.svg";
import sushiIcon from "../../assets/marker/food/sushi.svg";
import teishokuIcon from "../../assets/marker/food/teishoku.svg";
import udonIcon from "../../assets/marker/food/udon.svg";
import wagashiIcon from "../../assets/marker/food/wagashi.svg";
import washokuIcon from "../../assets/marker/food/washoku.svg";
import worldIcon from "../../assets/marker/food/world.svg";
import yakinikuIcon from "../../assets/marker/food/yakiniku.svg";
import yakitoriIcon from "../../assets/marker/food/yakitori.svg";
import yoshokuIcon from "../../assets/marker/food/yoshoku.svg";

// 음식 종류(restaurant_categories의 name)마다 지도에 찍고 종류 칩 앞에도 두는 그림
export const CATEGORY_ICON_URLS: Record<string, string> = {
  "라멘": ramenIcon,
  "우동·소바": udonIcon,
  "스시·해산물": sushiIcon,
  "돈카츠·튀김": katsuIcon,
  "중식": chineseIcon,
  "야키니쿠": yakinikuIcon,
  "장어·덮밥": donburiIcon,
  "카레": curryIcon,
  "요쇼쿠": yoshokuIcon,
  "오코노미야키·타코야키": okonomiyakiIcon,
  "고기 요리": meatIcon,
  "프렌치": frenchIcon,
  "가정식": teishokuIcon,
  "이탈리안": italianIcon,
  "레스토랑·기타": restaurantIcon,
  "스테이크·철판구이": steakIcon,
  "일본 전통 음식점": washokuIcon,
  "햄버거": burgerIcon,
  "한식": koreanIcon,
  "아시아·세계 음식": worldIcon,
  "이자카야": izakayaIcon,
  "바": barIcon,
  "야키토리": yakitoriIcon,
  "카페": cafeIcon,
  "디저트": dessertIcon,
  "빵": bakeryIcon,
  "화과자": wagashiIcon
};

// 음식 종류 그림으로 지도 표시를 만든다. 핀과 달리 그림 가운데가 식당 자리다
export function createCategoryMarkerIcon(category: string, size: number): google.maps.Icon {
  return {
    url: CATEGORY_ICON_URLS[category],
    scaledSize: new google.maps.Size(size, size),
    anchor: new google.maps.Point(size / 2, size / 2)
  };
}
