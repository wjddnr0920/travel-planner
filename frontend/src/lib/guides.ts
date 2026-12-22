// 처음 쓰는 사람에게 한 번만 보여 주는 안내. 봤다는 표시는 이 브라우저에 남긴다(로그인하지 않고도 쓰는 화면이라 계정에 두지 않는다).
// tour: 일정 화면의 3단계 안내, addPlace: [+ 장소 추가]가 지도 검색창으로 이어진다는 말풍선, drag: 카드를 끌어서 옮긴다는 말풍선
export type GuideName = "tour" | "addPlace" | "drag";

// 이 안내를 처음 보여 주는 것이면 true. 한 번 물으면 본 것으로 남긴다
export function takeFirstGuide(name: GuideName): boolean {
  const key = `plate:guide-seen:${name}`;
  if (localStorage.getItem(key) !== null) {
    return false;
  }
  localStorage.setItem(key, "1");
  return true;
}
