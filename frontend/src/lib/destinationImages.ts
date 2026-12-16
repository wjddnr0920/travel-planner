import destinationImages from "../data/destination-images.json";

// Supabase Storage(region-assets)에 올린 지방·도도부현 사진 목록.
// 지역마다 여러 장을 담을 수 있도록 배열로 둔다.
// 개발용과 서비스용 프로젝트가 달라 목록에는 파일 경로만 적고, 주소는 화면이 연결된 프로젝트로 만든다.

type RegionImageKey = keyof typeof destinationImages.regions;
type PrefectureImageKey = keyof typeof destinationImages.prefectures;

interface StoredImage {
  path: string;
  width: number;
  height: number;
}

const REGION_ASSETS_URL = new URL(
  "/storage/v1/object/public/region-assets/",
  import.meta.env.VITE_SUPABASE_URL as string
).href;

function withUrl(images: StoredImage[]) {
  return images.map((image) => ({ ...image, url: REGION_ASSETS_URL + image.path }));
}

// 지방 id로 사진 목록을 찾는다
export function getRegionImages(regionId: RegionImageKey) {
  return withUrl(destinationImages.regions[regionId]);
}

// 도도부현 영문 이름 소문자(예: "okinawa")로 사진 목록을 찾는다
export function getPrefectureImages(slug: string) {
  return withUrl(destinationImages.prefectures[slug as PrefectureImageKey]);
}
