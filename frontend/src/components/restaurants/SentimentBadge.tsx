import { Frown, Meh, Smile } from "lucide-react";

import { SENTIMENT_TONE } from "../../lib/restaurantBrowse";
import type { RestaurantSentiment } from "../../types";

const SENTIMENT_ICON = { 만족: Smile, 보통: Meh, 불만족: Frown };

// 후기 카드의 평가 배지. 식당 정보와 메인 화면 후기 예시가 함께 쓴다
export default function SentimentBadge({ sentiment }: { sentiment: RestaurantSentiment }) {
  const Icon = SENTIMENT_ICON[sentiment];
  return (
    <span className={`restaurants-review-badge restaurants-sentiment--${SENTIMENT_TONE[sentiment]}`}>
      <Icon aria-hidden="true" />
      {sentiment}
    </span>
  );
}
