// Google 지도 목록 링크(Maps URLs의 목록 열기). 장소 ID를 순서대로 넣으면 그 장소들이 Google 지도에 목록으로 열리고,
// 사용자가 거기서 새 목록이나 기존 목록에 저장한다. 한 링크에 20곳까지 들어가는데, 앱은 하루에 장소를 20곳까지만 받는다
export function googleMapsListUrl(placeIds: string[]): string {
  return `https://www.google.com/maps/@?api=1&map_action=shortlist&place_ids=${placeIds.join(",")}`;
}
