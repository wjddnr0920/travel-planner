import { ChevronRight, Heart } from "lucide-react";

import { formatDistance, formatOpeningIntervals } from "../lib/tripFormat";
import type { TripRestaurantCandidate } from "../types";
import RestaurantStats from "./restaurants/RestaurantStats";

interface RestaurantCandidateCardProps {
  candidate: TripRestaurantCandidate;
  // 거리 옆 표시(지금 식당, 1일차 저녁에 있음)
  badges: string[];
  // 이 여행에 찜한 식당이면 거리 옆에 하트 표시를 단다
  saved: boolean;
  // 식사 판정을 묶음 제목으로 알리지 않는 카드(찜한 식당 묶음)의 경고(예: "예상 식사 시간에 영업하지 않아요.")
  fitNote?: string;
  // 날짜를 정해 그날 영업시간을 받았는지
  travelDateKnown: boolean;
  selected: boolean;
  onSelect: () => void;
  onShowDetail: () => void;
}

// 식당 고르기 창의 후보 카드. 식당 둘러보기 카드처럼 오른쪽에 사진을 두고, 왼쪽에 거리·표시, 이름, 종류,
// 게시글·후기 수, 그날 영업시간을 둔다. 이름 버튼이 카드 전체를 덮어 카드 어디를 눌러도 고르고,
// 그 위의 "후기 보기"(후기가 없으면 "정보 보기")는 창 안에서 식당 정보를 연다
export default function RestaurantCandidateCard({
  candidate,
  badges,
  saved,
  fitNote,
  travelDateKnown,
  selected,
  onSelect,
  onShowDetail
}: RestaurantCandidateCardProps) {
  const { restaurant } = candidate;
  const detailLabel = candidate.review_count > 0 ? "후기 보기" : "정보 보기";

  return (
    <div className={`restaurant-candidate ${candidate.photo_url ? "has-photo" : ""} ${selected ? "is-selected" : ""}`.trim()}>
      <div className="restaurant-candidate-body">
        <div className="restaurant-candidate-top">
          <span className="airport-code-chip">{formatDistance(candidate.distance_m)}</span>
          {saved ? (
            <span className="restaurant-candidate-saved">
              <Heart aria-hidden="true" />
              찜
            </span>
          ) : null}
          {badges.map((badge) => (
            <span key={badge} className="trip-badge">
              {badge}
            </span>
          ))}
        </div>
        <button type="button" className="restaurant-candidate-select" aria-pressed={selected} onClick={onSelect}>
          {restaurant.name}
        </button>
        <span className="restaurant-candidate-category">{restaurant.category}</span>
        <RestaurantStats
          postCount={candidate.post_count}
          reviewCount={candidate.review_count}
          sentimentCounts={candidate.sentiment_counts}
        />
        {travelDateKnown ? (
          <span className="restaurant-candidate-hours">{formatOpeningIntervals(restaurant.opening_intervals)}</span>
        ) : null}
        {fitNote ? <span className="restaurant-candidate-fit">{fitNote}</span> : null}
        <button
          type="button"
          className="restaurant-candidate-more"
          aria-label={`${restaurant.name} ${detailLabel}`}
          onClick={onShowDetail}
        >
          {detailLabel}
          <ChevronRight aria-hidden="true" strokeWidth={2.4} />
        </button>
      </div>
      {candidate.photo_url ? (
        <span className="restaurant-candidate-photo">
          <img src={candidate.photo_url} alt="" loading="lazy" />
        </span>
      ) : null}
    </div>
  );
}
