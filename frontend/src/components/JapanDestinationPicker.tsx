import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft } from "lucide-react";

import japanMapSvgMarkup from "../assets/japan_resize.svg?raw";
import hokkaidoIntroImage from "../assets/picture/hokkaido/hokkaido.jpg";
import tohokuIntroImage from "../assets/picture/tohoku/tohoku.jpg";
import kantoIntroImage from "../assets/picture/kanto/kanto.jpg";
import chubuIntroImage from "../assets/picture/chubu/chubu.jpg";
import kansaiIntroImage from "../assets/picture/kansai/kansai.jpg";
import chugokuIntroImage from "../assets/picture/chugoku/chugoku.jpg";
import shikokuIntroImage from "../assets/picture/shikoku/shikoku.jpg";
import kyushuIntroImage from "../assets/picture/kyushu/kyushu.jpg";
import travelSelectIllust from "../assets/travel_select_illust.png";

type RegionId =
  | "hokkaido"
  | "tohoku"
  | "kanto"
  | "chubu"
  | "kansai"
  | "chugoku"
  | "shikoku"
  | "kyushu_okinawa";

interface PrefectureOption {
  code: string;
  label: string;
  value: string;
  regionId: RegionId;
}

interface RegionOption {
  id: RegionId;
  label: string;
  prefectures: PrefectureOption[];
}

interface RegionIntro {
  heading: string;
  description: string;
  tags: readonly string[];
  imageSrc: string;
  imageAlt: string;
}

interface PrefectureCardData {
  english: string;
  description: string;
  highlights: readonly string[];
  imageSrc: string;
  imageAlt: string;
}

const REGION_DATA: RegionOption[] = [
  {
    id: "hokkaido",
    label: "홋카이도",
    prefectures: [{ code: "01", label: "홋카이도", value: "홋카이도", regionId: "hokkaido" }]
  },
  {
    id: "tohoku",
    label: "도호쿠",
    prefectures: [
      { code: "02", label: "아오모리", value: "아오모리", regionId: "tohoku" },
      { code: "03", label: "이와테", value: "이와테", regionId: "tohoku" },
      { code: "04", label: "미야기", value: "미야기", regionId: "tohoku" },
      { code: "05", label: "아키타", value: "아키타", regionId: "tohoku" },
      { code: "06", label: "야마가타", value: "야마가타", regionId: "tohoku" },
      { code: "07", label: "후쿠시마", value: "후쿠시마", regionId: "tohoku" }
    ]
  },
  {
    id: "kanto",
    label: "간토",
    prefectures: [
      { code: "08", label: "이바라키", value: "이바라키", regionId: "kanto" },
      { code: "09", label: "도치기", value: "도치기", regionId: "kanto" },
      { code: "10", label: "군마", value: "군마", regionId: "kanto" },
      { code: "11", label: "사이타마", value: "사이타마", regionId: "kanto" },
      { code: "12", label: "지바", value: "지바", regionId: "kanto" },
      { code: "13", label: "도쿄", value: "도쿄", regionId: "kanto" },
      { code: "14", label: "가나가와", value: "가나가와", regionId: "kanto" }
    ]
  },
  {
    id: "chubu",
    label: "주부",
    prefectures: [
      { code: "15", label: "니가타", value: "니가타", regionId: "chubu" },
      { code: "16", label: "도야마", value: "도야마", regionId: "chubu" },
      { code: "17", label: "이시카와", value: "이시카와", regionId: "chubu" },
      { code: "18", label: "후쿠이", value: "후쿠이", regionId: "chubu" },
      { code: "19", label: "야마나시", value: "야마나시", regionId: "chubu" },
      { code: "20", label: "나가노", value: "나가노", regionId: "chubu" },
      { code: "21", label: "기후", value: "기후", regionId: "chubu" },
      { code: "22", label: "시즈오카", value: "시즈오카", regionId: "chubu" },
      { code: "23", label: "아이치", value: "아이치", regionId: "chubu" }
    ]
  },
  {
    id: "kansai",
    label: "간사이",
    prefectures: [
      { code: "24", label: "미에", value: "미에", regionId: "kansai" },
      { code: "25", label: "시가", value: "시가", regionId: "kansai" },
      { code: "26", label: "교토", value: "교토", regionId: "kansai" },
      { code: "27", label: "오사카", value: "오사카", regionId: "kansai" },
      { code: "28", label: "효고", value: "효고", regionId: "kansai" },
      { code: "29", label: "나라", value: "나라", regionId: "kansai" },
      { code: "30", label: "와카야마", value: "와카야마", regionId: "kansai" }
    ]
  },
  {
    id: "chugoku",
    label: "주고쿠",
    prefectures: [
      { code: "31", label: "돗토리", value: "돗토리", regionId: "chugoku" },
      { code: "32", label: "시마네", value: "시마네", regionId: "chugoku" },
      { code: "33", label: "오카야마", value: "오카야마", regionId: "chugoku" },
      { code: "34", label: "히로시마", value: "히로시마", regionId: "chugoku" },
      { code: "35", label: "야마구치", value: "야마구치", regionId: "chugoku" }
    ]
  },
  {
    id: "shikoku",
    label: "시코쿠",
    prefectures: [
      { code: "36", label: "도쿠시마", value: "도쿠시마", regionId: "shikoku" },
      { code: "37", label: "가가와", value: "가가와", regionId: "shikoku" },
      { code: "38", label: "에히메", value: "에히메", regionId: "shikoku" },
      { code: "39", label: "고치", value: "고치", regionId: "shikoku" }
    ]
  },
  {
    id: "kyushu_okinawa",
    label: "규슈/오키나와",
    prefectures: [
      { code: "40", label: "후쿠오카", value: "후쿠오카", regionId: "kyushu_okinawa" },
      { code: "41", label: "사가", value: "사가", regionId: "kyushu_okinawa" },
      { code: "42", label: "나가사키", value: "나가사키", regionId: "kyushu_okinawa" },
      { code: "43", label: "구마모토", value: "구마모토", regionId: "kyushu_okinawa" },
      { code: "44", label: "오이타", value: "오이타", regionId: "kyushu_okinawa" },
      { code: "45", label: "미야자키", value: "미야자키", regionId: "kyushu_okinawa" },
      { code: "46", label: "가고시마", value: "가고시마", regionId: "kyushu_okinawa" },
      { code: "47", label: "오키나와", value: "오키나와", regionId: "kyushu_okinawa" }
    ]
  }
];

const PREFECTURES = REGION_DATA.flatMap((region) => region.prefectures);
const PREFECTURE_BY_CODE = new Map(PREFECTURES.map((prefecture) => [prefecture.code, prefecture]));
const REGION_BY_ID = new Map(REGION_DATA.map((region) => [region.id, region]));
const REGION_CLASS_NAMES = REGION_DATA.map((region) => `jp-region-${region.id.replace("_", "-")}`);
const REGION_BADGE_POSITION: Record<RegionId, { left: string; top: string }> = {
  hokkaido: { left: "75%", top: "10%" },
  tohoku: { left: "83%", top: "45%" },
  kanto: { left: "81%", top: "63%" },
  chubu: { left: "48%", top: "50%" },
  kansai: { left: "43%", top: "63%" },
  chugoku: { left: "27%", top: "65%" },
  shikoku: { left: "40%", top: "90%" },
  kyushu_okinawa: { left: "47%", top: "95%" }
};

const REGION_HOVER_PATH_IDS_BY_ID: Record<RegionId, readonly string[]> = {
  hokkaido: [],
  tohoku: ["path1", "path2", "path36", "path37"],
  kanto: ["path8", "path9", "path10", "path11", "path40"],
  chubu: ["path12", "path13", "path14", "path15", "path16", "path17", "path18", "path41"],
  kansai: ["path19", "path20", "path21", "path22", "path23"],
  chugoku: ["path24", "path25", "path26"],
  shikoku: ["path27", "path28", "path29"],
  kyushu_okinawa: ["path30", "path31", "path32", "path33", "path34", "path35"]
};

const REGION_ID_BY_HOVER_PATH_ID = new Map<string, RegionId>();
for (const [regionId, pathIds] of Object.entries(REGION_HOVER_PATH_IDS_BY_ID) as Array<[RegionId, readonly string[]]>) {
  for (const pathId of pathIds) {
    REGION_ID_BY_HOVER_PATH_ID.set(pathId, regionId);
  }
}

const REGION_ENGLISH_LABEL: Record<RegionId, string> = {
  hokkaido: "Hokkaido",
  tohoku: "Tohoku",
  kanto: "Kanto",
  chubu: "Chubu",
  kansai: "Kansai",
  chugoku: "Chugoku",
  shikoku: "Shikoku",
  kyushu_okinawa: "Kyushu / Okinawa"
};

const DEFAULT_REGION_INTRO_IMAGE = hokkaidoIntroImage;

const REGION_INTRO_DATA: Record<RegionId, RegionIntro> = {
  hokkaido: {
    heading: "넓은 대자연과 겨울 축제, 풍부한 먹거리가 중심인 지방입니다.",
    description: "사계절마다 다른 풍경과 다채로운 체험이 기다리고 있습니다.",
    tags: ["자연", "온천", "미식", "전통문화"],
    imageSrc: hokkaidoIntroImage,
    imageAlt: "홋카이도 풍경"
  },
  tohoku: {
    heading: "깊은 자연과 전통 축제, 온천과 눈 풍경이 매력적인 곳입니다.",
    description: "자연 속 드라이브와 지역 식문화를 함께 즐길 수 있습니다.",
    tags: ["자연", "온천", "로컬음식", "전통"],
    imageSrc: tohokuIntroImage,
    imageAlt: "도호쿠 풍경"
  },
  kanto: {
    heading: "일본의 수도권이자 트렌디한 도심과 근교 휴양지가 조화를 이룹니다.",
    description: "도시 관광, 쇼핑, 미식, 당일치기 근교 여행을 모두 담기 좋습니다.",
    tags: ["도시", "쇼핑", "미식", "근교여행"],
    imageSrc: kantoIntroImage,
    imageAlt: "간토 풍경"
  },
  chubu: {
    heading: "웅장한 알프스 지형과 장인 정신이 깃든 곳입니다.",
    description: "풍경 중심 일정과 테마 여행을 구성하기 좋은 지역입니다.",
    tags: ["풍경", "역사", "온천", "자연"],
    imageSrc: chubuIntroImage,
    imageAlt: "주부 풍경"
  },
  kansai: {
    heading: "천 년의 역사와 독보적인 식도락 문화가 살아 숨 쉬는 서일본의 중심입니다.",
    description: "사찰, 미식, 야경 등 다양한 취향을 한 번에 만족시킬 수 있습니다.",
    tags: ["문화", "미식", "야경", "도시"],
    imageSrc: kansaiIntroImage,
    imageAlt: "간사이 풍경"
  },
  chugoku: {
    heading: "잔잔한 세토내해와 독특한 신화, 역사적 유산이 깊은 지방입니다.",
    description: "조용한 동선으로 깊이 있는 여행을 만들기에 적합합니다.",
    tags: ["역사", "바다", "온천", "자연"],
    imageSrc: chugokuIntroImage,
    imageAlt: "주고쿠 풍경"
  },
  shikoku: {
    heading: "예술의 섬들과 영적인 순례길이 있어 고즈넉한 매력이 있습니다.",
    description: "드라이브 코스와 자연 경관을 중심으로 편안한 일정이 가능합니다.",
    tags: ["섬여행", "드라이브", "자연", "미식"],
    imageSrc: shikokuIntroImage,
    imageAlt: "시코쿠 풍경"
  },
  kyushu_okinawa: {
    heading: "웅장한 화산 지형, 이국적인 역사, 아열대 휴양지가 모여 있습니다.",
    description: "온천, 해안, 지역 문화까지 폭넓은 테마를 담아낼 수 있습니다.",
    tags: ["온천", "바다", "자연", "로컬문화"],
    imageSrc: kyushuIntroImage,
    imageAlt: "규슈 오키나와 풍경"
  }
};

const PREFECTURE_ENGLISH_BY_CODE: Record<string, string> = {
  "01": "Hokkaido",
  "02": "Aomori",
  "03": "Iwate",
  "04": "Miyagi",
  "05": "Akita",
  "06": "Yamagata",
  "07": "Fukushima",
  "08": "Ibaraki",
  "09": "Tochigi",
  "10": "Gunma",
  "11": "Saitama",
  "12": "Chiba",
  "13": "Tokyo",
  "14": "Kanagawa",
  "15": "Niigata",
  "16": "Toyama",
  "17": "Ishikawa",
  "18": "Fukui",
  "19": "Yamanashi",
  "20": "Nagano",
  "21": "Gifu",
  "22": "Shizuoka",
  "23": "Aichi",
  "24": "Mie",
  "25": "Shiga",
  "26": "Kyoto",
  "27": "Osaka",
  "28": "Hyogo",
  "29": "Nara",
  "30": "Wakayama",
  "31": "Tottori",
  "32": "Shimane",
  "33": "Okayama",
  "34": "Hiroshima",
  "35": "Yamaguchi",
  "36": "Tokushima",
  "37": "Kagawa",
  "38": "Ehime",
  "39": "Kochi",
  "40": "Fukuoka",
  "41": "Saga",
  "42": "Nagasaki",
  "43": "Kumamoto",
  "44": "Oita",
  "45": "Miyazaki",
  "46": "Kagoshima",
  "47": "Okinawa"
};

const PREFECTURE_IMAGE_BY_PATH = import.meta.glob("../assets/picture/**/*.jpg", {
  eager: true,
  import: "default"
}) as Record<string, string>;

const PREFECTURE_IMAGE_REGION_BY_ID: Record<RegionId, string> = {
  hokkaido: "hokkaido",
  tohoku: "tohoku",
  kanto: "kanto",
  chubu: "chubu",
  kansai: "kansai",
  chugoku: "chugoku",
  shikoku: "shikoku",
  kyushu_okinawa: "kyushu"
};

function toPrefectureImagePath(prefecture: PrefectureOption): string | null {
  if (prefecture.code === "47") {
    return "../assets/picture/okinawa/okinawa.jpg";
  }

  const english = PREFECTURE_ENGLISH_BY_CODE[prefecture.code];
  if (!english) {
    return null;
  }

  const slug = english.toLowerCase();
  const regionFolder = PREFECTURE_IMAGE_REGION_BY_ID[prefecture.regionId];
  return `../assets/picture/${regionFolder}/${slug}/${slug}.jpg`;
}

function toPrefectureImageSrc(prefecture: PrefectureOption): string {
  const path = toPrefectureImagePath(prefecture);
  if (path) {
    const image = PREFECTURE_IMAGE_BY_PATH[path];
    if (image) {
      return image;
    }
  }

  return REGION_INTRO_DATA[prefecture.regionId]?.imageSrc ?? DEFAULT_REGION_INTRO_IMAGE;
}

const PREFECTURE_FEATURE_BY_CODE: Record<string, { description: string; highlights: readonly [string, string] }> = {
  "01": { description: "일본 최북단의 광활한 설원", highlights: ["삿포로", "하코다테"] },
  "02": { description: "울창한 원시림과 사과의 고향", highlights: ["히로사키성", "네부타 축제"] },
  "03": { description: "웅장한 자연과 은하철도의 모티브", highlights: ["주손지", "게이비케이 계곡"] },
  "04": { description: "푸른 바다와 다테 마사무네의 도시", highlights: ["센다이", "마츠시마"] },
  "05": { description: "유서 깊은 온천 마을과 무사 거리", highlights: ["뉴토 온천", "가쿠노다테"] },
  "06": { description: "겨울 수빙과 신비로운 산사의 고장", highlights: ["자오 온천", "야마데라"] },
  "07": { description: "사무라이 역사의 중심지", highlights: ["아이즈와카마츠", "오우치주쿠"] },
  "08": { description: "계절마다 피어나는 꽃바다의 향연", highlights: ["히타치 해변공원", "가이라쿠엔"] },
  "09": { description: "화려한 세계문화유산과 온천의 고장", highlights: ["닛코 동조궁", "기누가와 온천"] },
  "10": { description: "지친 몸을 녹이는 명품 온천수", highlights: ["쿠사츠 온천", "이카호 온천"] },
  "11": { description: "에도 시대의 정취를 품은 소도시", highlights: ["가와고에", "지치부"] },
  "12": { description: "테마파크와 끝없는 해안선의 매력", highlights: ["디즈니랜드", "나리타산"] },
  "13": { description: "전통과 현대가 공존하는 메가시티", highlights: ["시부야", "아사쿠사"] },
  "14": { description: "푸른 바다와 세련된 항구 도시", highlights: ["요코하마", "하코네마치"] },
  "15": { description: "쌀과 사케의 고향", highlights: ["에치고유자와", "사도섬"] },
  "16": { description: "알펜루트의 시작점", highlights: ["다테야마", "쿠로베 협곡 열차"] },
  "17": { description: "전통 공예와 정원의 도시", highlights: ["가나자와", "겐로쿠엔"] },
  "18": { description: "공룡과 선(禪)의 도시", highlights: ["에이헤이지", "공룡박물관"] },
  "19": { description: "후지산 조망의 명소", highlights: ["후지산", "가와구치코"] },
  "20": { description: "일본 알프스의 중심", highlights: ["가루이자와", "마츠모토성"] },
  "21": { description: "전통 마을과 깨끗한 청류의 보고", highlights: ["시라카와고", "다카야마"] },
  "22": { description: "녹차와 후지산의 고향", highlights: ["후지산", "아타미 온천"] },
  "23": { description: "일본 제조업과 로봇 공학의 중심", highlights: ["나고야", "지브리 파크"] },
  "24": { description: "일본 신도(神道)의 성지", highlights: ["이세신궁", "구마노"] },
  "25": { description: "일본 최대의 호수가 만든 풍경", highlights: ["비와호", "히코네성"] },
  "26": { description: "천 년의 세월을 간직한 고도(古都)", highlights: ["청수사", "금각사"] },
  "27": { description: "화려한 야경과 식도락의 천국", highlights: ["도톤보리", "USJ"] },
  "28": { description: "이국적인 항구와 명품 소고기의 고장", highlights: ["고베", "히메지성"] },
  "29": { description: "사슴들이 거니는 고대 역사의 숨결", highlights: ["나라 공원", "도다이지"] },
  "30": { description: "신비로운 영산과 청정 바다의 조화", highlights: ["고야산", "시라하마"] },
  "31": { description: "끝없는 모래언덕과 은하수의 땅", highlights: ["돗토리 사구", "코난 마을"] },
  "32": { description: "신화의 숨결과 일본 최고의 정원", highlights: ["이즈모타이샤", "마쓰에성"] },
  "33": { description: "일본 3대 정원의 도시", highlights: ["구라시키 미관지구", "고라쿠엔"] },
  "34": { description: "바다 위 붉은 도리와 평화의 염원", highlights: ["미야지마", "오쿠노시마"] },
  "35": { description: "유신의 역사가 살아있는 땅", highlights: ["츠노시마 대교", "이와쿠니"] },
  "36": { description: "소용돌이치는 바다와 정열의 축제", highlights: ["나루토 소용돌이", "아와오도리"] },
  "37": { description: "예술의 섬과 우동의 본고장", highlights: ["사누키 우동", "다카마츠"] },
  "38": { description: "3천 년 온천과 감귤 향 가득한 도시", highlights: ["도고 온천", "마츠야마성"] },
  "39": { description: "태평양을 품은 호쾌한 대자연", highlights: ["가쓰라하마", "시만토강"] },
  "40": { description: "규슈의 관문, 라멘의 도시", highlights: ["하카타", "다자이후 텐만구"] },
  "41": { description: "은은한 도자기와 미인 온천의 고장", highlights: ["우레시노 온천", "요시노가리 유적"] },
  "42": { description: "이국적인 항구와 밤하늘의 불빛", highlights: ["하우스텐보스", "이나사야마 야경"] },
  "43": { description: "거대한 활화산과 난공불락의 성", highlights: ["아소산", "구마모토성"] },
  "44": { description: "일본 최고의 온천 천국", highlights: ["벳푸", "유후인"] },
  "45": { description: "남국풍의 해안선과 신화의 계곡", highlights: ["다카치호 협곡", "산멧세 니치난"] },
  "46": { description: "활화산의 연기와 모래 찜질 온천", highlights: ["사쿠라지마", "이부스키"] },
  "47": { description: "에메랄드빛 바다와 동양의 하와이", highlights: ["추라우미 수족관", "나하 국제거리"] }
};

interface JapanDestinationPickerProps {
  value: string;
  onChange: (destination: string) => void;
  mode?: "region" | "prefecture";
  onProceedToPrefectureStep?: () => void;
  onBackToRegionStep?: () => void;
  onProceedToDetailsStep?: () => void;
  onStartManualPlan?: () => void;
}

function fitViewBox(mapSvg: SVGSVGElement, pathElements: SVGPathElement[], padding: number) {
  if (pathElements.length === 0) {
    return;
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const path of pathElements) {
    try {
      const box = path.getBBox();
      minX = Math.min(minX, box.x);
      minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.width);
      maxY = Math.max(maxY, box.y + box.height);
    } catch {
      // skip invalid bounds
    }
  }

  if (Number.isFinite(minX) && Number.isFinite(minY) && Number.isFinite(maxX) && Number.isFinite(maxY)) {
    const width = Math.max(1, maxX - minX + padding * 2);
    const height = Math.max(1, maxY - minY + padding * 2);
    mapSvg.setAttribute("viewBox", `${minX - padding} ${minY - padding} ${width} ${height}`);
  }
}

function updateOkinawaInsetPosition(mapSvg: SVGSVGElement, board: HTMLDivElement, mapContainer: HTMLDivElement) {
  const okinawaPath = mapSvg.querySelector<SVGPathElement>("#JP-47");
  if (!okinawaPath) {
    return;
  }

  try {
    const islandRect = okinawaPath.getBoundingClientRect();
    const containerRect = mapContainer.getBoundingClientRect();
    if (containerRect.width <= 0 || containerRect.height <= 0) {
      return;
    }
    const centerX = islandRect.left + islandRect.width / 2 - containerRect.left;
    const centerY = islandRect.top + islandRect.height / 2 - containerRect.top;
    board.style.setProperty("--jp-okinawa-center-x", `${((centerX / containerRect.width) * 100).toFixed(2)}%`);
    board.style.setProperty("--jp-okinawa-center-y", `${((centerY / containerRect.height) * 100).toFixed(2)}%`);
  } catch {
    // keep fallback css values
  }
}

export default function JapanDestinationPicker({
  value,
  onChange,
  mode = "region",
  onProceedToPrefectureStep,
  onBackToRegionStep,
  onProceedToDetailsStep,
  onStartManualPlan
}: JapanDestinationPickerProps) {
  const isRegionMode = mode === "region";
  const isPrefectureMode = mode === "prefecture";
  const [openedRegionId, setOpenedRegionId] = useState<RegionId | null>(null);
  const [hoveredRegionId, setHoveredRegionId] = useState<RegionId | null>(null);
  const [showCreateStartPanel, setShowCreateStartPanel] = useState(false);
  const regionMapBoardRef = useRef<HTMLDivElement | null>(null);
  const regionMapContainerRef = useRef<HTMLDivElement | null>(null);

  const selectedPrefecture = useMemo(() => {
    const normalized = value.trim();
    if (!normalized) {
      return null;
    }
    return PREFECTURES.find((prefecture) => prefecture.value === normalized || prefecture.label === normalized) ?? null;
  }, [value]);

  const selectedRegionFromValue = useMemo(() => {
    const normalized = value.trim();
    if (!normalized) {
      return null;
    }
    const matchedRegion = REGION_DATA.find((region) => region.label === normalized);
    if (matchedRegion) {
      return matchedRegion;
    }
    if (selectedPrefecture) {
      return REGION_BY_ID.get(selectedPrefecture.regionId) ?? null;
    }
    return null;
  }, [selectedPrefecture, value]);

  const activeRegionId = openedRegionId ?? selectedPrefecture?.regionId ?? selectedRegionFromValue?.id ?? null;
  const activeRegion = activeRegionId ? REGION_BY_ID.get(activeRegionId) ?? null : null;
  const selectedCode = selectedPrefecture?.code ?? null;
  const focusedRegion = hoveredRegionId ? REGION_BY_ID.get(hoveredRegionId) ?? null : activeRegion;
  const focusedRegionPosition = focusedRegion ? REGION_BADGE_POSITION[focusedRegion.id] : null;
  const previewRegion = activeRegion ?? REGION_BY_ID.get("hokkaido") ?? null;
  const previewIntro = previewRegion ? REGION_INTRO_DATA[previewRegion.id] : null;
  const regionPreviewTitle = activeRegion?.label ?? "지방을 선택해 주세요";
  const regionPreviewEnglish = previewRegion ? REGION_ENGLISH_LABEL[previewRegion.id] : "Japan Region";
  const regionPreviewDotClass = previewRegion ? `jp-region-preview-dot--${previewRegion.id.replace("_", "-")}` : "";
  const regionDescriptionHeading = previewIntro?.heading ?? "지방 정보를 불러오지 못했습니다.";
  const regionTags = previewIntro?.tags ?? [];
  const canProceedToPrefectureStep = activeRegion !== null;
  const activePrefectures = activeRegion?.prefectures ?? [];
  const hasPrefectureSelection = selectedPrefecture !== null;
  const selectedPrefectureCardData = selectedPrefecture ? toPrefectureCardData(selectedPrefecture) : null;
  const activeRegionDotClass = activeRegion
    ? `jp-prefecture-stage-region-dot--${activeRegion.id.replace("_", "-")}`
    : "jp-prefecture-stage-region-dot--default";
  const startPanelTitle = selectedPrefecture ? `${selectedPrefecture.label} 여행을 어떻게 시작할까요?` : "여행을 어떻게 시작할까요?";

  function toPrefectureCardData(prefecture: PrefectureOption): PrefectureCardData {
    const regionIntro = REGION_INTRO_DATA[prefecture.regionId];
    const preset = PREFECTURE_FEATURE_BY_CODE[prefecture.code];
    const english = PREFECTURE_ENGLISH_BY_CODE[prefecture.code] ?? prefecture.label;
    const defaultHighlightA = regionIntro?.tags[0] ?? "여행";
    const defaultHighlightB = regionIntro?.tags[1] ?? "명소";
    const imageSrc = toPrefectureImageSrc(prefecture);
    return {
      english,
      description: preset?.description ?? `${prefecture.label}만의 매력을 발견해 보세요`,
      highlights: preset?.highlights ?? [defaultHighlightA, defaultHighlightB],
      imageSrc,
      imageAlt: `${prefecture.label} 풍경`
    };
  }

  function handleSelectPrefecture(prefecture: PrefectureOption) {
    setOpenedRegionId(prefecture.regionId);
    if (selectedCode === prefecture.code) {
      const region = REGION_BY_ID.get(prefecture.regionId);
      onChange(region?.label ?? "");
      return;
    }
    onChange(prefecture.value);
  }

  function handleSelectRegion(regionId: RegionId) {
    setOpenedRegionId(regionId);
    const selectedRegion = REGION_BY_ID.get(regionId);
    if (!selectedRegion) {
      return;
    }
    if (isRegionMode) {
      onChange(selectedRegion.label);
      return;
    }
    if (selectedPrefecture && selectedPrefecture.regionId !== regionId) {
      onChange("");
    }
  }

  useEffect(() => {
    if (!isRegionMode) {
      return;
    }

    const board = regionMapBoardRef.current;
    const container = regionMapContainerRef.current;
    if (!board || !container) {
      return;
    }

    const mapSvg = container.querySelector("svg");
    if (!mapSvg) {
      return;
    }

    const paths = Array.from(mapSvg.querySelectorAll<SVGPathElement>("path[id^='JP-']"));
    fitViewBox(mapSvg, paths, 6);
    mapSvg.setAttribute("width", "100%");
    mapSvg.setAttribute("height", "100%");
    mapSvg.setAttribute("preserveAspectRatio", "xMidYMid meet");

    for (const path of paths) {
      const normalizedCode = path.id.replace("JP-", "").padStart(2, "0");
      const prefecture = PREFECTURE_BY_CODE.get(normalizedCode);

      path.classList.add("jp-map-prefecture");
      path.classList.remove(...REGION_CLASS_NAMES);
      path.classList.remove("jp-map-prefecture--region", "jp-map-prefecture--detail");
      path.classList.remove("is-selected", "is-region-active", "is-detail-candidate", "is-detail-muted");
      path.onclick = null;
      path.onmouseenter = null;
      path.onmouseleave = null;

      if (!prefecture) {
        continue;
      }

      path.classList.add(`jp-region-${prefecture.regionId.replace("_", "-")}`);

      path.classList.add("jp-map-prefecture--region");
      if (activeRegionId && prefecture.regionId === activeRegionId) {
        path.classList.add("is-region-active");
      }
      path.onclick = () => handleSelectRegion(prefecture.regionId);

      path.onmouseenter = () => setHoveredRegionId(prefecture.regionId);
      path.onmouseleave = () => setHoveredRegionId((prev) => (prev === prefecture.regionId ? null : prev));
    }

    for (const [pathId, regionId] of REGION_ID_BY_HOVER_PATH_ID) {
      const path = mapSvg.querySelector<SVGPathElement>(`#${pathId}`);
      if (!path) {
        continue;
      }
      path.style.pointerEvents = "stroke";
      path.onmouseenter = () => setHoveredRegionId(regionId);
      path.onmouseleave = () => setHoveredRegionId((prev) => (prev === regionId ? null : prev));
    }

    const syncInset = () => updateOkinawaInsetPosition(mapSvg, board, container);
    syncInset();
    const rafId = window.requestAnimationFrame(syncInset);
    window.addEventListener("resize", syncInset);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", syncInset);
    };
  }, [activeRegionId, isRegionMode]);

  useEffect(() => {
    if (!isRegionMode) {
      setHoveredRegionId(null);
    }
  }, [isRegionMode]);

  useEffect(() => {
    if (!isPrefectureMode) {
      setShowCreateStartPanel(false);
      return;
    }
    if (!hasPrefectureSelection) {
      setShowCreateStartPanel(false);
    }
  }, [hasPrefectureSelection, isPrefectureMode, selectedCode]);

  if (isPrefectureMode) {
    return (
      <section className="jp-prefecture-stage">
        <header className="jp-prefecture-stage-header">
          <button type="button" className="jp-prefecture-back-button" onClick={onBackToRegionStep} aria-label="지방 선택으로 돌아가기">
            <ChevronLeft className="jp-prefecture-back-icon" aria-hidden="true" />
          </button>
          <div className="jp-prefecture-stage-copy">
            <span className={`jp-prefecture-stage-region-dot ${activeRegionDotClass}`} aria-hidden="true" />
            <p className="jp-prefecture-stage-region">{activeRegion?.label ?? "도도부현"}</p>
            <p className="jp-prefecture-stage-guide">방문할 도도부현을 선택해 주세요</p>
          </div>
        </header>

        <div className="jp-prefecture-stage-layout">
          <section className="jp-prefecture-catalog">
            {activePrefectures.length > 0 ? (
              <div className="jp-prefecture-card-grid" role="list" aria-label={`${activeRegion?.label ?? "선택"} 선택 가능한 도도부현`}>
                {activePrefectures.map((prefecture) => {
                  const cardData = toPrefectureCardData(prefecture);
                  const isSelected = selectedCode === prefecture.code;
                  return (
                    <button
                      key={prefecture.code}
                      type="button"
                      className={`jp-prefecture-card ${isSelected ? "is-selected" : ""}`}
                      onClick={() => handleSelectPrefecture(prefecture)}
                      role="listitem"
                    >
                      <div className="jp-prefecture-card-media">
                        <img className="jp-prefecture-card-image" src={cardData.imageSrc} alt={cardData.imageAlt} loading="lazy" />
                        <span className={`jp-prefecture-card-check ${isSelected ? "is-selected" : ""}`} aria-hidden="true">
                          <Check className="jp-prefecture-card-check-icon" aria-hidden="true" />
                        </span>
                        <div className="jp-prefecture-card-overlay">
                          <p className="jp-prefecture-card-name">{prefecture.label}</p>
                          <p className="jp-prefecture-card-english">{cardData.english}</p>
                        </div>
                      </div>
                      <div className="jp-prefecture-card-body">
                        <p className="jp-prefecture-card-description">{cardData.description}</p>
                        <div className="jp-prefecture-card-tags">
                          {cardData.highlights.map((highlight) => (
                            <span key={highlight} className="jp-prefecture-card-tag">
                              {highlight}
                            </span>
                          ))}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="jp-empty-text">지방을 다시 선택해 주세요.</p>
            )}
          </section>

          <aside className={`jp-prefecture-summary-panel ${showCreateStartPanel ? "is-start-mode" : ""}`} aria-label="선택한 도도부현">
            {showCreateStartPanel && hasPrefectureSelection ? (
              <section className="jp-prefecture-start-panel">
                <div className="jp-prefecture-start-main">
                  <div className="jp-prefecture-start-copy">
                    <p className="jp-prefecture-start-title">{startPanelTitle}</p>
                    <p className="jp-prefecture-start-description">
                      아직 어디로 갈지 고민된다면
                      <br />
                      인기 여행지와 AI 추천 코스를 먼저
                      <br />
                      확인해보세요.
                    </p>
                  </div>
                  <div className="jp-prefecture-start-visual">
                    <img className="jp-prefecture-start-illust" src={travelSelectIllust} alt="" loading="lazy" />
                  </div>
                </div>

                <div className="jp-prefecture-start-actions">
                  <div className="jp-prefecture-start-action-card is-ai">
                    <button type="button" className="primary-button jp-prefecture-start-ai-button" onClick={onProceedToDetailsStep}>
                      AI 추천 코스 보기
                    </button>
                    <p className="jp-prefecture-start-helper">
                      여행 스타일과 선호도를 입력하면
                      <br />
                      <span className="jp-prefecture-start-helper-highlight">AI가 맞춤 일정을 추천</span>해 드려요
                    </p>
                  </div>

                  <div className="jp-prefecture-start-or-divider" aria-hidden="true">
                    <span>또는</span>
                  </div>

                  <div className="jp-prefecture-start-action-card is-manual">
                    <button type="button" className="secondary-button jp-prefecture-start-manual-button" onClick={onStartManualPlan}>
                      직접 일정 만들기
                    </button>
                    <p className="jp-prefecture-start-helper jp-prefecture-start-helper--manual">
                      <span className="jp-prefecture-start-helper-muted">추가 정보 입력 없이</span>
                      <br />
                      <strong>바로 일정을 직접 구성</strong>할 수 있어요
                    </p>
                  </div>
                </div>

                <button type="button" className="jp-prefecture-start-reset-button" onClick={() => setShowCreateStartPanel(false)}>
                  {"\u2190 도도부현 다시 선택하기"}
                </button>
              </section>
            ) : (
              <>
                <header className="jp-prefecture-summary-head">
                  <span className="jp-prefecture-summary-pin" aria-hidden="true">
                    <svg viewBox="0 0 24 24" role="presentation" focusable="false">
                      <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Zm0-7.8a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z" />
                    </svg>
                  </span>
                  <p className="jp-prefecture-summary-title">선택한 도도부현</p>
                </header>

                <div className="jp-prefecture-summary-body">
                  {selectedPrefecture && selectedPrefectureCardData ? (
                    <div className="jp-prefecture-summary-item">
                      <img
                        className="jp-prefecture-summary-thumb"
                        src={selectedPrefectureCardData.imageSrc}
                        alt={selectedPrefectureCardData.imageAlt}
                        loading="lazy"
                      />
                      <div className="jp-prefecture-summary-copy">
                        <p className="jp-prefecture-summary-name">{selectedPrefecture.label}</p>
                        <p className="jp-prefecture-summary-meta">{selectedPrefectureCardData.highlights.join(", ")}</p>
                      </div>
                    </div>
                  ) : (
                    <div className="jp-prefecture-summary-empty">
                      <span className="jp-prefecture-summary-empty-icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" role="presentation" focusable="false">
                          <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Zm0-7.8a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z" />
                        </svg>
                      </span>
                      <p className="jp-prefecture-summary-empty-title">아직 선택된 도도부현이 없습니다</p>
                      <p className="jp-prefecture-summary-empty-description">카드를 클릭하여 선택하세요</p>
                    </div>
                  )}
                </div>

                <footer className="jp-prefecture-summary-foot">
                  <button
                    type="button"
                    className="primary-button jp-prefecture-summary-action"
                    disabled={!hasPrefectureSelection}
                    onClick={() => setShowCreateStartPanel(true)}
                  >
                    <span>일정 만들기</span>
                  </button>
                </footer>
              </>
            )}
          </aside>
        </div>
      </section>
    );
  }

  return (
    <div className="jp-destination-picker jp-destination-picker--region-step">
      <section className="jp-map-card jp-map-card--region">
        <div className="jp-map-card-header">
          <div className="jp-map-card-header-copy">
            <p className="input-title jp-map-title">지방 선택</p>
            <p className="jp-map-subtitle">먼저 여행할 지방을 선택해 주세요.</p>
          </div>
        </div>

        <div className="jp-map-board" ref={regionMapBoardRef}>
          <div
            ref={regionMapContainerRef}
            className="jp-map-svg-wrap jp-map-svg-wrap--region"
            dangerouslySetInnerHTML={{ __html: japanMapSvgMarkup }}
          />
          {focusedRegion && focusedRegionPosition ? (
            <div className="jp-region-focus-badge" style={{ left: focusedRegionPosition.left, top: focusedRegionPosition.top }}>
              <span className="jp-region-focus-icon" aria-hidden="true">
                <Check className="jp-region-focus-icon-svg" aria-hidden="true" />
              </span>
              <span>{focusedRegion.label}</span>
            </div>
          ) : null}
        </div>

        <div className="jp-map-legend" role="list" aria-label="일본 지방 범례">
          {REGION_DATA.map((region) => (
            <button
              key={region.id}
              type="button"
              className={`jp-map-legend-item ${activeRegionId === region.id ? "is-active" : ""}`}
              role="listitem"
              onClick={() => handleSelectRegion(region.id)}
            >
              <span className={`jp-map-legend-dot jp-map-legend-dot--${region.id.replace("_", "-")}`} aria-hidden="true" />
              {region.label}
            </button>
          ))}
        </div>
      </section>

      <div className="jp-right-column">
        <section className="jp-selector-card jp-selector-card--region-preview">
          <div className="jp-region-preview-hero">
            <img
              className="jp-region-preview-image"
              src={previewIntro?.imageSrc ?? DEFAULT_REGION_INTRO_IMAGE}
              alt={previewIntro?.imageAlt ?? "Region"}
            />
            <div className="jp-region-preview-overlay">
              <p className="jp-region-preview-en">
                <span className={`jp-region-preview-dot ${regionPreviewDotClass}`} aria-hidden="true" />
                {regionPreviewEnglish}
              </p>
              <p className={`jp-region-preview-title ${activeRegion ? "is-selected" : ""}`}>{regionPreviewTitle}</p>
            </div>
          </div>

          <div className="jp-region-preview-body">
            <p className="jp-region-intro-heading">{regionDescriptionHeading}</p>

            <div className="jp-region-intro-tags" role="list" aria-label="여행 키워드">
              {regionTags.map((tag) => (
                <span key={tag} className="jp-region-intro-tag" role="listitem">
                  <Check className="jp-region-intro-tag-icon" aria-hidden="true" />
                  {tag}
                </span>
              ))}
            </div>

            <div className="jp-region-step-prefectures">
              <p className="jp-region-include-title">
                <span className="jp-region-include-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" role="presentation" focusable="false">
                    <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Zm0-7.8a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z" />
                  </svg>
                </span>
                {"\ub3c4\ub3c4\ubd80\ud604"}
              </p>
              {activeRegion ? (
                <div className="jp-region-step-prefecture-list" role="list" aria-label="도도부현 목록">
                  {activeRegion.prefectures.map((prefecture) => (
                    <span key={prefecture.code} className="jp-prefecture-chip jp-prefecture-chip--static" role="listitem">
                      {prefecture.label}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="jp-empty-text">{"\uba3c\uc800 \uc9c0\ub3c4\uc5d0\uc11c \uad8c\uc5ed\uc744 \uc120\ud0dd\ud574 \uc8fc\uc138\uc694."}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            className="primary-button jp-region-step-next"
            disabled={!canProceedToPrefectureStep}
            onClick={onProceedToPrefectureStep}
          >
            <span>{"\ub2e4\uc74c: \ub3c4\ub3c4\ubd80\ud604 \uc120\ud0dd"}</span>
            <span className="jp-region-step-next-arrow" aria-hidden="true">
              {"\u2192"}
            </span>
          </button>
        </section>
      </div>
    </div>
  );
}
