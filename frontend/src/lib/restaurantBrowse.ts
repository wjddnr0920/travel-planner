// 식당 둘러보기 지역 화면: 큰 범위·종류 집계, 이름 검색, 정렬, 요일별 영업시간 문구.
// 정렬 기준(게시글 많은 순·만족 후기 많은 순)은 식당 고르기 창의 정렬도 같이 쓴다

import { formatOpeningIntervals } from "./tripFormat";
import type { RegionRestaurant, RestaurantOpeningDay, RestaurantSentiment, TripRestaurantCandidate } from "../types";

// 큰 범위. 탭을 이 순서로 놓는다
export const RESTAURANT_SCOPES = ["식당", "이자카야·바", "카페·디저트"];

// 평가 배지를 이 순서로 놓는다
export const SENTIMENTS: RestaurantSentiment[] = ["만족", "보통", "불만족"];

// 평가 배지 색(클래스 이름)
export const SENTIMENT_TONE: Record<RestaurantSentiment, "satisfied" | "neutral" | "dissatisfied"> = {
  만족: "satisfied",
  보통: "neutral",
  불만족: "dissatisfied"
};

// 정렬에 쓰는 게시글·후기 수. 둘러보기 식당과 고르기 창 후보가 같은 값을 가진다
type RestaurantCounts = Pick<RegionRestaurant, "post_count" | "review_count" | "sentiment_counts">;

// 게시글 많은 순: 게시글 수, 같으면 후기 수
function comparePosts(a: RestaurantCounts, b: RestaurantCounts): number {
  return b.post_count - a.post_count || b.review_count - a.review_count;
}

// 만족 후기 많은 순: 만족 후기 수, 같으면 불만족 후기가 적은 곳. 불만족 후기만 있는 곳은 맨 아래로 간다
function compareSatisfied(a: RestaurantCounts, b: RestaurantCounts): number {
  const satisfied = b.sentiment_counts["만족"] - a.sentiment_counts["만족"];
  return satisfied || a.sentiment_counts["불만족"] - b.sentiment_counts["불만족"];
}

export type RestaurantSort = "posts" | "satisfied" | "name";

export const SORT_OPTIONS: Array<{ value: RestaurantSort; label: string }> = [
  { value: "posts", label: "게시글 많은 순" },
  { value: "satisfied", label: "만족 후기 많은 순" },
  { value: "name", label: "이름순" }
];

function compareName(a: RegionRestaurant, b: RegionRestaurant): number {
  return a.name.localeCompare(b.name, "ko");
}

// 게시글 많은 순·만족 후기 많은 순은 같으면 이름순
const SORT_COMPARE: Record<RestaurantSort, (a: RegionRestaurant, b: RegionRestaurant) => number> = {
  posts: (a, b) => comparePosts(a, b) || compareName(a, b),
  satisfied: (a, b) => compareSatisfied(a, b) || compareName(a, b),
  name: compareName
};

export function sortRestaurants(restaurants: RegionRestaurant[], sort: RestaurantSort): RegionRestaurant[] {
  return [...restaurants].sort(SORT_COMPARE[sort]);
}

// 식당 고르기 창의 정렬. 게시글 많은 순·만족 후기 많은 순도 같으면 가까운 곳이 앞이다
export type CandidateSort = "distance" | "posts" | "satisfied";

export const CANDIDATE_SORT_OPTIONS: Array<{ value: CandidateSort; label: string }> = [
  { value: "distance", label: "가까운 순" },
  { value: "posts", label: "게시글 많은 순" },
  { value: "satisfied", label: "만족 후기 많은 순" }
];

function compareDistance(a: TripRestaurantCandidate, b: TripRestaurantCandidate): number {
  return a.distance_m - b.distance_m;
}

const CANDIDATE_SORT_COMPARE: Record<CandidateSort, (a: TripRestaurantCandidate, b: TripRestaurantCandidate) => number> = {
  distance: compareDistance,
  posts: (a, b) => comparePosts(a, b) || compareDistance(a, b),
  satisfied: (a, b) => compareSatisfied(a, b) || compareDistance(a, b)
};

export function sortCandidates(candidates: TripRestaurantCandidate[], sort: CandidateSort): TripRestaurantCandidate[] {
  return [...candidates].sort(CANDIDATE_SORT_COMPARE[sort]);
}

// 이름에 검색어가 들어간 식당. 영문 이름도 있어 대소문자를 가리지 않는다
export function matchesName(restaurant: RegionRestaurant, query: string): boolean {
  return restaurant.name.toLowerCase().includes(query.trim().toLowerCase());
}

// 종류별 곳 수. 많은 순, 같으면 이름순
export function countCategories(restaurants: Array<{ category: string }>): Array<{ category: string; count: number }> {
  const counts = new Map<string, number>();
  for (const restaurant of restaurants) {
    counts.set(restaurant.category, (counts.get(restaurant.category) ?? 0) + 1);
  }
  return [...counts]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, "ko"));
}

// 영업시간 표의 요일 순서(월~일)와 이름. 요일 번호는 일요일=0이다
export const OPENING_WEEKDAYS: Array<[number, string]> = [
  [1, "월"],
  [2, "화"],
  [3, "수"],
  [4, "목"],
  [5, "금"],
  [6, "토"],
  [0, "일"]
];

// 요일 하나의 영업시간 문구. 0시부터 다음 날 0시까지면 24시간 영업이다
export function describeOpeningDay(day: RestaurantOpeningDay): string {
  if (day.status === "closed") {
    return "휴무";
  }
  if (day.status === "unknown") {
    return "확인 안 됨";
  }
  const [first] = day.intervals;
  if (day.intervals.length === 1 && first[0] === 0 && first[1] === 1440) {
    return "24시간 영업";
  }
  return formatOpeningIntervals(day.intervals);
}
