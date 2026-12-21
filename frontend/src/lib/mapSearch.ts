// 일정 지도에서 장소를 찾을 때 구글에 묻는 규칙.
// 글자를 칠 때는 이름이 맞는 곳을 묻고, Enter로 찾을 때는 친 말이 가리키는 곳(지역 이름, 다른 지역, 보이는 지도 안)을 정한다

import type { MatchedRestaurant } from "../types";

// 결과 목록에 한 번에 받는 곳 수(구글 한도)
export const SEARCH_RESULT_LIMIT = 20;

// 연결이 끊기면 이만큼까지 다시 묻는다
const ASK_ATTEMPTS = 3;
// 지역 이름에서 친 글자 뒤에 붙는 말(오타루 → 오타루시, 기온 → 기온마치 미나미가와)
const REGION_SUFFIX = /^(시|구|군|현|부|도|초|마치|정|촌|무라|섬)?( .*)?$/;
// 지역 이름으로 찾으면 그 지역의 관광지를 보여 준다
const REGION_SIGHTS = "관광지";
export const regionWords = (region: string) => `${region} ${REGION_SIGHTS}`;

export interface PlaceName {
  placeId: string;
  name: string;
  detail: string;
  // 숙박하는 곳(호텔·료칸 등)인지
  isLodging: boolean;
}

// 친 글자(text)로 이름을 물어본 답
export interface NameAnswer {
  text: string;
  // 이름이 맞는 곳. 지역은 넣지 않는다
  places: PlaceName[];
  // 친 글자가 지역 이름이면 그 지역을 찾을 말
  region: string | null;
}

// 찾을 범위: 이 범위 안에서만(restriction), 또는 이 범위를 기준으로 밖까지(bias)
export type SearchArea =
  | { locationRestriction: google.maps.LatLngBoundsLiteral }
  | { locationBias: google.maps.LatLngBoundsLiteral };

export interface PlaceSearch {
  words: string;
  where: SearchArea;
  // 지도를 옮겨 [이 지역 검색]을 누르면 찾을 말
  hereWords: string;
}

// 검색 결과의 우리 식당에 붙이는 버튼의 글과 모양. 구글 평점 수와 헷갈리지 않게 plate를 붙이고, 후기가 없으면 회색으로 정보만 있다고 알린다
export function restaurantMark({ review_count: reviewCount }: MatchedRestaurant): { label: string; className: string } {
  return reviewCount > 0
    ? { label: `plate 후기 ${reviewCount}개`, className: "plate-mark" }
    : { label: "plate 식당 정보", className: "plate-mark is-plain" };
}

// 연결이 끊기면 다시 묻고, 끝내 답을 받지 못하면 null
async function askUntilAnswered<T>(ask: () => Promise<T>): Promise<T | null> {
  for (let attempt = 0; attempt < ASK_ATTEMPTS; attempt += 1) {
    try {
      return await ask();
    } catch {
      // 다시 묻는다
    }
  }
  return null;
}

// 이름이 맞는 곳을 보고 있는 지도(area)를 기준으로 묻는다. 부를 때마다 요금이 매겨진다(Autocomplete Requests)
export async function askNames(text: string, area: google.maps.LatLngBoundsLiteral): Promise<NameAnswer | null> {
  const { AutocompleteSuggestion } = (await google.maps.importLibrary("places")) as google.maps.PlacesLibrary;
  const answer = await askUntilAnswered(() =>
    AutocompleteSuggestion.fetchAutocompleteSuggestions({ input: text, language: "ko", region: "jp", locationBias: area })
  );
  if (answer === null) {
    return null;
  }
  const found = answer.suggestions.map(({ placePrediction }) => ({
    placeId: placePrediction!.placeId,
    name: placePrediction!.mainText?.text ?? placePrediction!.text.text,
    detail: placePrediction!.secondaryText?.text ?? "",
    isRegion: placePrediction!.types.includes("political"),
    isLodging: placePrediction!.types.includes("lodging")
  }));
  const isTypedRegion = found.some(
    ({ isRegion, name }) => isRegion && name.startsWith(text) && REGION_SUFFIX.test(name.slice(text.length))
  );
  return {
    text,
    places: found.filter(({ isRegion }) => !isRegion),
    // 표기가 다르거나(노보리베츠 → 노보리베쓰시) 덜 쳤어도 맨 앞이 지역이면 그 지역 이름으로 찾는다
    region: isTypedRegion ? text : found[0]?.isRegion ? found[0].name : null
  };
}

// 숙박하는 곳만 찾는 조건
const LODGING_ONLY = { includedType: "lodging", useStrictTypeFiltering: true };
// 한 곳이 숙박하는 곳인지 물을 때 그 자리에서 보는 거리(m)
const ONE_PLACE_RADIUS_M = 20;
const METERS_PER_DEGREE = 111_000;

// 찾은 곳의 장소 ID만 받는다. 이 검색은 요금이 없다
async function findPlaceIds(
  words: string,
  where: SearchArea,
  only: Partial<typeof LODGING_ONLY> = {}
): Promise<string[] | null> {
  const { Place } = (await google.maps.importLibrary("places")) as google.maps.PlacesLibrary;
  const answer = await askUntilAnswered(() =>
    Place.searchByText({
      textQuery: words,
      fields: ["id"],
      language: "ko",
      region: "jp",
      maxResultCount: SEARCH_RESULT_LIMIT,
      ...where,
      ...only
    })
  );
  return answer && answer.places.map(({ id }) => id);
}

// 찾은 곳 중 숙박하는 곳의 장소 ID. 같은 말과 범위에서 숙박하는 곳만 걸러 한 번 더 묻는다. 답을 받지 못하면 비어 있다
export async function findLodgings(words: string, where: SearchArea): Promise<ReadonlySet<string>> {
  return new Set((await findPlaceIds(words, where, LODGING_ONLY)) ?? []);
}

// 지도에서 누른 한 곳이 숙박하는 곳인지. 그 자리의 숙박하는 곳을 찾아 같은 곳이 있는지 본다.
// 찾는 말은 "hotel"이어야 한다("호텔"이나 "숙소"로 물으면 이름이 영어인 호텔을 빠뜨린다)
export async function isLodging(placeId: string, position: google.maps.LatLng): Promise<boolean> {
  const { lat, lng } = position.toJSON();
  const height = ONE_PLACE_RADIUS_M / METERS_PER_DEGREE;
  const width = height / Math.cos((lat * Math.PI) / 180);
  const spot = { south: lat - height, north: lat + height, west: lng - width, east: lng + width };
  return (await findLodgings("hotel", { locationRestriction: spot })).has(placeId);
}

// Enter로 찾을 말과 범위를 정한다. 찾는 곳이 없으면 null. answer는 같은 말로 이미 이름을 물어봤을 때의 답이다.
// - 지역 이름(오타루): 그 지역의 관광지
// - 다른 지역을 붙인 말(삿포로를 보며 "오타루 스시"): 그 지역. 지도 안에서 찾은 곳과 밖까지 찾은 곳이 하나도 겹치지 않는 것으로 안다
// - 그 밖의 말(라멘): 보이는 지도 안
export async function decideSearch(
  words: string,
  area: google.maps.LatLngBoundsLiteral,
  answer: NameAnswer | null
): Promise<PlaceSearch | null> {
  let region = answer?.region ?? null;
  if (region === null) {
    const [inside, around] = await Promise.all([
      findPlaceIds(words, { locationRestriction: area }),
      findPlaceIds(words, { locationBias: area })
    ]);
    // 지역 이름은 밖까지 찾으면 그 지역 한 곳만 나온다. 아직 물어보지 않은 말이면 지역인지 물어본다
    if (answer === null && around?.length === 1) {
      region = (await askNames(words, area))?.region ?? null;
    }
    if (region === null) {
      if (inside?.length === 0 && around?.length === 0) {
        return null;
      }
      const elsewhere =
        inside !== null && around !== null && around.length > 0 && !around.some((id) => inside.includes(id));
      return { words, where: elsewhere ? { locationBias: area } : { locationRestriction: area }, hereWords: words };
    }
  }
  return { words: regionWords(region), where: { locationBias: area }, hereWords: REGION_SIGHTS };
}
