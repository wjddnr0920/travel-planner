import bakerySvg from "../../assets/marker/food/bakery.svg?raw";
import barSvg from "../../assets/marker/food/bar.svg?raw";
import burgerSvg from "../../assets/marker/food/burger.svg?raw";
import cafeSvg from "../../assets/marker/food/cafe.svg?raw";
import chineseSvg from "../../assets/marker/food/chinese.svg?raw";
import currySvg from "../../assets/marker/food/curry.svg?raw";
import dessertSvg from "../../assets/marker/food/dessert.svg?raw";
import donburiSvg from "../../assets/marker/food/donburi.svg?raw";
import frenchSvg from "../../assets/marker/food/french.svg?raw";
import italianSvg from "../../assets/marker/food/italian.svg?raw";
import izakayaSvg from "../../assets/marker/food/izakaya.svg?raw";
import katsuSvg from "../../assets/marker/food/katsu.svg?raw";
import koreanSvg from "../../assets/marker/food/korean.svg?raw";
import meatSvg from "../../assets/marker/food/meat.svg?raw";
import okonomiyakiSvg from "../../assets/marker/food/okonomiyaki.svg?raw";
import ramenSvg from "../../assets/marker/food/ramen.svg?raw";
import restaurantSvg from "../../assets/marker/food/restaurant.svg?raw";
import steakSvg from "../../assets/marker/food/steak.svg?raw";
import sushiSvg from "../../assets/marker/food/sushi.svg?raw";
import teishokuSvg from "../../assets/marker/food/teishoku.svg?raw";
import udonSvg from "../../assets/marker/food/udon.svg?raw";
import wagashiSvg from "../../assets/marker/food/wagashi.svg?raw";
import washokuSvg from "../../assets/marker/food/washoku.svg?raw";
import worldSvg from "../../assets/marker/food/world.svg?raw";
import yakinikuSvg from "../../assets/marker/food/yakiniku.svg?raw";
import yakitoriSvg from "../../assets/marker/food/yakitori.svg?raw";
import yoshokuSvg from "../../assets/marker/food/yoshoku.svg?raw";

// 음식 종류(restaurant_categories의 name)마다 지도에 찍고 종류 칩 앞에도 두는 그림(svg 글자).
// 지도 표시는 이 그림을 테두리 원 안에 넣어 만들어서 글자로 불러온다
const CATEGORY_ICON_SVGS: Record<string, string> = {
  "라멘": ramenSvg,
  "우동·소바": udonSvg,
  "스시·해산물": sushiSvg,
  "돈카츠·튀김": katsuSvg,
  "중식": chineseSvg,
  "야키니쿠": yakinikuSvg,
  "장어·덮밥": donburiSvg,
  "카레": currySvg,
  "요쇼쿠": yoshokuSvg,
  "오코노미야키·타코야키": okonomiyakiSvg,
  "고기 요리": meatSvg,
  "프렌치": frenchSvg,
  "가정식": teishokuSvg,
  "이탈리안": italianSvg,
  "레스토랑·기타": restaurantSvg,
  "스테이크·철판구이": steakSvg,
  "일본 전통 음식점": washokuSvg,
  "햄버거": burgerSvg,
  "한식": koreanSvg,
  "아시아·세계 음식": worldSvg,
  "이자카야": izakayaSvg,
  "바": barSvg,
  "야키토리": yakitoriSvg,
  "카페": cafeSvg,
  "디저트": dessertSvg,
  "빵": bakerySvg,
  "화과자": wagashiSvg
};

function svgUrl(svg: string): string {
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

// 종류 칩 앞에 두는 그림 주소
export const CATEGORY_ICON_URLS: Record<string, string> = Object.fromEntries(
  Object.entries(CATEGORY_ICON_SVGS).map(([category, svg]) => [category, svgUrl(svg)])
);

// 테두리 색. 내 일정 식당은 목록의 식사 점과 같은 주황, 둘러보는 식당(식당 둘러보기·겹쳐 찍는 식당·식당 고르기 창 후보)은 회색
export const ITINERARY_RING_COLOR = "#e08a2c";
const BROWSE_RING_COLOR = "#6b7280";
const RING_WIDTH = 3.5;
// 테두리 안 그림의 크기(지름에 대한 비율)
const RING_ART_RATIO = 0.62;
// 확대 단계가 바뀔 때마다 그림을 다시 넣어서, 만든 주소는 모아 두고 다시 쓴다
const ringIconUrls = new Map<string, string>();

// 음식 종류 그림을 흰 원에 넣고 색 테두리를 두른 지도 표시. size는 테두리까지의 지름이고, 핀과 달리 그림 가운데가 식당 자리다
export function createCategoryMarkerIcon(category: string, size: number, ringColor = BROWSE_RING_COLOR): google.maps.Icon {
  const key = `${category}|${size}|${ringColor}`;
  let url = ringIconUrls.get(key);
  if (!url) {
    const art = Math.round(size * RING_ART_RATIO * 10) / 10;
    const offset = (size - art) / 2;
    // 그림 svg의 바깥 크기를 테두리 안 자리와 크기로 바꾼다
    const artSvg = CATEGORY_ICON_SVGS[category].replace(/^<svg\b[^>]*>/, (tag) =>
      tag
        .replace(/\s(?:width|height)="[^"]*"/g, "")
        .replace("<svg", `<svg x="${offset}" y="${offset}" width="${art}" height="${art}"`)
    );
    url = svgUrl(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
        `<circle cx="${size / 2}" cy="${size / 2}" r="${size / 2 - 1.5}" fill="#ffffff" stroke="${ringColor}" stroke-width="${RING_WIDTH}"/>` +
        `${artSvg}</svg>`
    );
    ringIconUrls.set(key, url);
  }
  return {
    url,
    scaledSize: new google.maps.Size(size, size),
    anchor: new google.maps.Point(size / 2, size / 2)
  };
}
