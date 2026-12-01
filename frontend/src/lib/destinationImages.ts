import destinationImages from "../data/destination-images.json";

// Supabase Storage(region-assets)에 올린 지방·도도부현 사진 목록.
// 지역마다 여러 장을 담을 수 있도록 배열로 둔다.

type RegionImageKey = keyof typeof destinationImages.regions;
type PrefectureImageKey = keyof typeof destinationImages.prefectures;

// 지방 id로 사진 목록을 찾는다
export function getRegionImages(regionId: RegionImageKey) {
  return destinationImages.regions[regionId];
}

// 도도부현 영문 이름 소문자(예: "okinawa")로 사진 목록을 찾는다
export function getPrefectureImages(slug: string) {
  return destinationImages.prefectures[slug as PrefectureImageKey];
}
