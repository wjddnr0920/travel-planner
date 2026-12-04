import { useEffect, useState } from "react";
import { ArrowRight, ExternalLink, LayoutGrid, Map as MapIcon, MessageSquareText, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";

import { getRestaurantRegionCounts } from "../../api";
import type { RestaurantRegionCounts, RestaurantSentiment } from "../../types";
import SentimentBadge from "../restaurants/SentimentBadge";

// 곳 수가 많은 순으로 보여 줄 음식 종류 수
const CATEGORY_LIMIT = 8;

const FEATURES: Array<{ icon: LucideIcon; text: string }> = [
  { icon: MapIcon, text: "지도에서 지역별 분포 보기" },
  { icon: LayoutGrid, text: "라멘·우동·이자카야처럼 음식 종류별로 보기" },
  { icon: MessageSquareText, text: "원문 게시글 링크와 함께 후기 확인하기" }
];

interface SampleReview {
  name: string;
  // 식당 둘러보기의 식당 정보 주소
  path: string;
  place: string;
  sentiment: RestaurantSentiment;
  text: string;
  postUrl: string;
}

// 후기 예시: 식당 둘러보기에 실제로 보이는 후기를 옮겨 적은 고정 데이터
const SAMPLE_REVIEWS: SampleReview[] = [
  {
    name: "라이스카레 만텐",
    path: "/restaurants/tokyo/5",
    place: "도쿄 · 카레",
    sentiment: "만족",
    text: "카츠카레가 800엔에 양이 많고, 카레가 진해서 맛있다는 후기예요.",
    postUrl: "https://gall.dcinside.com/mgallery/board/view/?id=nokanto&no=802817&search_head=100&page=1"
  },
  {
    name: "시나노",
    path: "/restaurants/hokkaido/3",
    place: "홋카이도 · 라멘",
    sentiment: "보통",
    text: "간이 센 음식을 좋아한다면 추천하기 어렵지만, 고소하고 깔끔한 닭 육수를 즐기고 싶다면 추천할 만하다는 후기예요.",
    postUrl: "https://gall.dcinside.com/mgallery/board/view/?id=nokanto&no=710036&search_head=100&page=11"
  }
];

// 메인 화면의 식당 둘러보기 소개: 전체·음식 종류별 곳 수, 할 수 있는 것, 후기 예시
export default function RestaurantShowcase() {
  const [counts, setCounts] = useState<RestaurantRegionCounts | null>(null);

  // 곳 수는 소개를 돕는 숫자라, 불러오지 못하면 숫자 없이 문장과 버튼만 보여 준다
  useEffect(() => {
    const controller = new AbortController();
    getRestaurantRegionCounts(controller.signal).then(setCounts, () => undefined);
    return () => controller.abort();
  }, []);

  const total = counts ? Object.values(counts.scope_counts).reduce((sum, count) => sum + count, 0) : null;
  const topCategories = counts
    ? Object.entries(counts.category_counts)
        .sort(([nameA, countA], [nameB, countB]) => countB - countA || nameA.localeCompare(nameB, "ko"))
        .slice(0, CATEGORY_LIMIT)
    : [];

  return (
    <section id="restaurants" className="main-restaurants" aria-labelledby="main-restaurants-title">
      <div className="main-restaurants-copy">
        <div className="main-section-head">
          <p className="main-eyebrow">RESTAURANTS</p>
          {/* 좁은 화면에서는 줄바꿈을 숨겨 글이 자연스럽게 이어지게 한다 */}
          <h2 id="main-restaurants-title">
            한국인 여행자가 다녀온 식당,{" "}
            <br className="main-restaurants-break" />
            일정 없이 둘러볼 수도 있어요
          </h2>
          <p className="main-section-lead">
            한국인 여행자의 커뮤니티 게시글에 나온 일본 식당
            {total === null ? "이에요." : ` ${total.toLocaleString("ko-KR")}곳이에요.`} AI 추천 일정의 식사 장소도 이
            식당들에서 골라요.
          </p>
        </div>

        <ul className="main-restaurants-features">
          {FEATURES.map(({ icon: FeatureIcon, text }) => (
            <li key={text}>
              <span className="main-restaurants-feature-icon">
                <FeatureIcon aria-hidden="true" />
              </span>
              {text}
            </li>
          ))}
        </ul>

        {topCategories.length > 0 ? (
          <div className="main-restaurants-categories">
            <p id="main-restaurants-categories-title">음식 종류별 식당 수</p>
            <ul aria-labelledby="main-restaurants-categories-title">
              {topCategories.map(([name, count]) => (
                <li key={name}>
                  {name}
                  <span>{count.toLocaleString("ko-KR")}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <Link className="main-restaurants-button" to="/restaurants">
          식당 둘러보기
          <ArrowRight aria-hidden="true" />
        </Link>
      </div>

      <div className="main-restaurants-samples">
        {SAMPLE_REVIEWS.map((review) => (
          <article key={review.path} className="main-restaurant-sample">
            <div className="main-restaurant-sample-head">
              <div>
                <h3>
                  <Link to={review.path}>{review.name}</Link>
                </h3>
                <p>{review.place}</p>
              </div>
              <SentimentBadge sentiment={review.sentiment} />
            </div>
            <p className="main-restaurant-sample-text">{review.text}</p>
            <a className="restaurants-post-link" href={review.postUrl} target="_blank" rel="noreferrer">
              원문 게시글 보기
              <ExternalLink aria-hidden="true" />
            </a>
          </article>
        ))}
        <p className="main-restaurants-note">후기는 원문을 읽기 쉽게 다듬어 보여 주고, 원문 게시글 링크를 함께 달아요.</p>
      </div>
    </section>
  );
}
