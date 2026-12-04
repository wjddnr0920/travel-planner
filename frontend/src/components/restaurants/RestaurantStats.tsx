import { SENTIMENTS, SENTIMENT_TONE } from "../../lib/restaurantBrowse";
import type { RestaurantSentiment } from "../../types";

interface RestaurantStatsProps {
  postCount: number;
  reviewCount: number;
  sentimentCounts: Record<RestaurantSentiment, number>;
}

// 게시글·후기 수와 평가별 후기 수. 후기가 없으면 "후기 없음"이다. 목록 카드와 식당 정보가 함께 쓴다
export default function RestaurantStats({ postCount, reviewCount, sentimentCounts }: RestaurantStatsProps) {
  return (
    <span className="restaurants-stats">
      <span className="restaurants-stat">게시글 {postCount}개</span>
      <span className="restaurants-stat-dot" aria-hidden="true">
        ·
      </span>
      {reviewCount === 0 ? (
        <span className="restaurants-stat is-muted">후기 없음</span>
      ) : (
        <>
          <span className="restaurants-stat">후기 {reviewCount}개</span>
          {SENTIMENTS.filter((sentiment) => sentimentCounts[sentiment] > 0).map((sentiment) => (
            <span key={sentiment} className={`restaurants-sentiment restaurants-sentiment--${SENTIMENT_TONE[sentiment]}`}>
              {sentiment} {sentimentCounts[sentiment]}
            </span>
          ))}
        </>
      )}
    </span>
  );
}
