// 식당 둘러보기 지도 화면에서 고르는 지역: 전국, 지방 전체(간사이 등), 도도부현(오사카 등)

import {
  PREFECTURE_BY_SLUG,
  PREFECTURE_ENGLISH_BY_CODE,
  REGION_DATA,
  toPrefectureSlug,
  type RegionId
} from "./prefectures";
import type { RegionRestaurant } from "../types";

export interface RestaurantArea {
  // 주소에 쓰는 이름(/restaurants/kansai)
  slug: string;
  label: string;
  // 이 지역에 드는 도도부현(DB의 영어 이름). 전국이면 null
  prefectures: ReadonlySet<string> | null;
}

// 지역 고르기 목록의 도도부현 하나
export interface PrefectureArea extends RestaurantArea {
  // DB의 영어 이름
  prefecture: string;
  // 이름만으로 떠올리기 어려운 곳에 함께 적는 도시(효고 → 고베)
  city?: string;
}

export interface AreaRegion {
  id: RegionId;
  label: string;
  // 지방 이름 아래에 적는 도시
  city: string;
  // 지방 전체. 도도부현이 하나인 홋카이도는 그 도도부현이 곧 전체라 없다
  whole: RestaurantArea | null;
  prefectures: PrefectureArea[];
}

const REGION_CITIES: Record<RegionId, string> = {
  hokkaido: "삿포로",
  tohoku: "센다이",
  kanto: "도쿄",
  chubu: "나고야",
  kansai: "오사카·교토",
  chugoku: "히로시마",
  shikoku: "다카마쓰",
  kyushu_okinawa: "후쿠오카"
};

const PREFECTURE_CITIES: Record<string, string | undefined> = {
  "01": "삿포로",
  "03": "모리오카",
  "04": "센다이",
  "08": "미토",
  "09": "닛코",
  "10": "쿠사츠",
  "11": "가와고에",
  "12": "나리타",
  "14": "요코하마",
  "17": "가나자와",
  "19": "가와구치코",
  "20": "마쓰모토",
  "21": "다카야마",
  "23": "나고야",
  "24": "이세",
  "25": "히코네",
  "28": "고베",
  "32": "마쓰에",
  "35": "시모노세키",
  "37": "다카마쓰",
  "38": "마쓰야마",
  "44": "벳푸",
  "47": "나하"
};

// 목록 카드에 도도부현 이름 대신 적는 알려진 도시. 도도부현별로 도시(모두 DB의 영어 이름)와 화면에 적는 이름이다.
// 다른 도도부현에 이름이 같은 도시가 있어(군마의 온천 마을 쿠사츠와 시가의 구사쓰시) 도도부현별로 나눈다.
// 도도부현과 이름이 같은 도시(오사카 등)는 넣지 않는다
const KNOWN_CITIES: Record<string, Record<string, string | undefined> | undefined> = {
  Hokkaido: {
    Sapporo: "삿포로",
    Hakodate: "하코다테",
    Otaru: "오타루",
    Obihiro: "오비히로",
    Biei: "비에이",
    Kushiro: "구시로",
    Asahikawa: "아사히카와"
  },
  Iwate: { Morioka: "모리오카" },
  Miyagi: { Sendai: "센다이" },
  Ibaraki: { Mito: "미토" },
  Gunma: { Kusatsu: "쿠사츠" },
  Saitama: { Kawagoe: "가와고에" },
  Chiba: { Narita: "나리타" },
  Kanagawa: { Yokohama: "요코하마", Kamakura: "가마쿠라", Hakone: "하코네" },
  Ishikawa: { Kanazawa: "가나자와" },
  Yamanashi: { Fujikawaguchiko: "가와구치코" },
  Nagano: { Matsumoto: "마쓰모토" },
  Gifu: { Takayama: "다카야마" },
  Shizuoka: { Atami: "아타미" },
  Aichi: { Nagoya: "나고야" },
  Mie: { Ise: "이세" },
  Shiga: { Hikone: "히코네" },
  Hyogo: { Kobe: "고베", Himeji: "히메지" },
  Shimane: { Matsue: "마쓰에" },
  Yamaguchi: { Shimonoseki: "시모노세키" },
  Kagawa: { Takamatsu: "다카마쓰" },
  Ehime: { Matsuyama: "마쓰야마" },
  Fukuoka: { Kitakyushu: "기타큐슈" },
  Oita: { Beppu: "벳푸", Yufu: "유후인" },
  Okinawa: { Naha: "나하", Ishigaki: "이시가키" }
};

export const NATION_AREA: RestaurantArea = { slug: "all", label: "전국", prefectures: null };

export const AREA_REGIONS: AreaRegion[] = REGION_DATA.map((region) => {
  const prefectures = region.prefectures.map((option) => {
    const prefecture = PREFECTURE_ENGLISH_BY_CODE[option.code];
    return {
      slug: toPrefectureSlug(option),
      label: option.label,
      prefectures: new Set([prefecture]),
      prefecture,
      city: PREFECTURE_CITIES[option.code]
    };
  });
  const whole =
    prefectures.length > 1
      ? {
          slug: region.id.replace("_", "-"),
          label: region.label,
          prefectures: new Set(prefectures.map((area) => area.prefecture))
        }
      : null;
  return { id: region.id, label: region.label, city: REGION_CITIES[region.id], whole, prefectures };
});

// 주소의 지역 이름으로 찾는다
export const AREA_BY_SLUG = new Map(
  [NATION_AREA, ...AREA_REGIONS.flatMap((region) => [...(region.whole ? [region.whole] : []), ...region.prefectures])].map(
    (area) => [area.slug, area]
  )
);

export function isInArea(area: RestaurantArea, prefecture: string): boolean {
  return area.prefectures === null || area.prefectures.has(prefecture);
}

// 여러 도도부현을 볼 때 목록 카드에 적는 곳: 알려진 도시면 도시 이름, 아니면 도도부현 이름
export function placeLabel({ prefecture, city }: RegionRestaurant): string {
  const knownCity = city === null ? undefined : KNOWN_CITIES[prefecture]?.[city];
  return knownCity ?? PREFECTURE_BY_SLUG.get(prefecture.toLowerCase())!.label;
}
