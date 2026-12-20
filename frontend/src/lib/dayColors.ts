// 지도의 전체 일정 보기에서 날마다 쓰는 색(1일차부터, 여행은 8일까지).
// 지도처럼 모든 색이 서로 붙을 수 있는 곳에서도 1~5일차 색끼리는 색약이 있어도 구분되고, 6~8일차 색은 앞의 색과 비슷한 쌍이 있다.
// 숙소(파랑 H)·공항(보라 A) 핀과 헷갈리는 파랑·보라는 쓰지 않는다
const DAY_COLORS = ["#ec4647", "#008a17", "#f2a600", "#00b894", "#9c3d8f", "#29a8e0", "#00897b", "#ff7f6e"];
// 핀 안 숫자 색. 흰 숫자가 잘 보이지 않는 밝은 색(노랑·청록·하늘·산호)은 검정
const DAY_INKS = ["#ffffff", "#ffffff", "#151c2c", "#151c2c", "#ffffff", "#151c2c", "#ffffff", "#151c2c"];

export function dayColor(day: number): string {
  return DAY_COLORS[day - 1];
}

export function dayInk(day: number): string {
  return DAY_INKS[day - 1];
}
