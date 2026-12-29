import { Loader } from "@googlemaps/js-api-loader";

// 지도를 그리지 못했을 때 지도 자리에 보여 주는 문구. 키가 없는 건 개발 설정 문제라 키 이름을 적는다
export const MAP_LOAD_ERROR = "지도를 불러오지 못했어요. 잠시 후 새로고침해 주세요.";
export const MAP_KEY_MISSING_ERROR = "지도 키(VITE_GOOGLE_MAPS_API_KEY)가 없어 지도를 불러오지 못했어요.";

let cachedLoader: Loader | null = null;
let cachedApiKey = "";

export function getGoogleMapsLoader(apiKey: string): Loader {
  if (!cachedLoader || cachedApiKey !== apiKey) {
    cachedApiKey = apiKey;
    cachedLoader = new Loader({
      apiKey,
      version: "weekly",
      libraries: ["places"],
      // 한국 기준 지도: 지도를 넓게 볼 때 바다 이름이 "동해"로 나온다
      region: "KR"
    });
  }

  return cachedLoader;
}
