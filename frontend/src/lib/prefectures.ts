// 일본 지방·도도부현 데이터와 지역 검색. 지역 선택 화면과 메인 화면이 함께 쓴다

import { getPrefectureImages } from "./destinationImages";

export type RegionId =
  | "hokkaido"
  | "tohoku"
  | "kanto"
  | "chubu"
  | "kansai"
  | "chugoku"
  | "shikoku"
  | "kyushu_okinawa";

export interface PrefectureOption {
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

export const REGION_DATA: RegionOption[] = [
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

export const PREFECTURES = REGION_DATA.flatMap((region) => region.prefectures);
export const REGION_BY_ID = new Map(REGION_DATA.map((region) => [region.id, region]));
// 여행 입력의 도도부현 값(한국어 이름)으로 찾는다
export const PREFECTURE_BY_VALUE = new Map(PREFECTURES.map((prefecture) => [prefecture.value, prefecture]));

export const PREFECTURE_ENGLISH_BY_CODE: Record<string, string> = {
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

// 도도부현 영문 이름 소문자. 사진 목록의 키와 식당 둘러보기 주소(/restaurants/osaka)에 쓴다
export function toPrefectureSlug(prefecture: PrefectureOption): string {
  return PREFECTURE_ENGLISH_BY_CODE[prefecture.code].toLowerCase();
}

// 식당 둘러보기 주소의 도도부현 이름(영문 소문자)으로 찾는다
export const PREFECTURE_BY_SLUG = new Map(PREFECTURES.map((prefecture) => [toPrefectureSlug(prefecture), prefecture]));

// 당분간 사진 목록의 첫 장만 쓴다.
export function toPrefectureImageSrc(prefecture: PrefectureOption): string {
  return getPrefectureImages(toPrefectureSlug(prefecture))[0].url;
}

export const PREFECTURE_FEATURE_BY_CODE: Record<string, { description: string; highlights: readonly [string, string] }> = {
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

export interface PrefectureMatch {
  prefecture: PrefectureOption;
  // 후보 옆에 붙이는 설명. 대표 명소로 찾았으면 그 명소, 아니면 지방 이름
  hint: string;
  // 검색어가 이 도도부현의 이름(한국어·영문)과 똑같은지
  exact: boolean;
}

// 검색 결과로 보여 주는 최대 개수. 지방 이름으로 찾으면 그 지방 도도부현이 모두 나오게, 가장 많은 주부(9곳)에 맞춘다
const SEARCH_RESULT_LIMIT = 9;

// 띄어쓰기와 영문 대소문자를 무시하고 비교한다
function normalizeSearchText(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}

// 검색에 쓰는 이름을 미리 맞춰 둔다
const SEARCH_ENTRIES = REGION_DATA.flatMap((region) =>
  region.prefectures.map((prefecture) => ({
    prefecture,
    regionLabel: region.label,
    names: [prefecture.label, PREFECTURE_ENGLISH_BY_CODE[prefecture.code]].map(normalizeSearchText),
    region: normalizeSearchText(region.label),
    highlights: PREFECTURE_FEATURE_BY_CODE[prefecture.code].highlights
  }))
);

// 도도부현 이름(한국어·영문), 지방 이름, 대표 명소로 지역을 찾는다(예: "삿포로" → 홋카이도).
// 이름이 검색어로 시작하는 곳, 이름에 검색어가 들어간 곳, 지방 이름이 맞는 곳, 대표 명소가 맞는 곳 순이고,
// 같은 순위에서는 북쪽 도도부현부터 보여 준다
export function searchPrefectures(query: string): PrefectureMatch[] {
  const keyword = normalizeSearchText(query);
  if (!keyword) {
    return [];
  }

  const ranked: Array<PrefectureMatch & { rank: number }> = [];
  for (const entry of SEARCH_ENTRIES) {
    const { prefecture, regionLabel } = entry;
    const exact = entry.names.includes(keyword);
    const highlight = entry.highlights.find((item) => normalizeSearchText(item).includes(keyword));
    if (entry.names.some((name) => name.startsWith(keyword))) {
      ranked.push({ prefecture, hint: regionLabel, exact, rank: 0 });
    } else if (entry.names.some((name) => name.includes(keyword))) {
      ranked.push({ prefecture, hint: regionLabel, exact, rank: 1 });
    } else if (entry.region.includes(keyword)) {
      ranked.push({ prefecture, hint: regionLabel, exact, rank: 2 });
    } else if (highlight) {
      ranked.push({ prefecture, hint: highlight, exact, rank: 3 });
    }
  }

  return ranked
    .sort((a, b) => a.rank - b.rank)
    .slice(0, SEARCH_RESULT_LIMIT)
    .map(({ prefecture, hint, exact }) => ({ prefecture, hint, exact }));
}
