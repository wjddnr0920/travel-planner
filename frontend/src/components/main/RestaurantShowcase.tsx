import { useEffect, useState } from "react";
import { ArrowRight, ExternalLink, LayoutGrid, Map as MapIcon, MessageSquareText, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";

import { getRestaurantRegionCounts, listRestaurantReviewSamples } from "../../api";
import { AI_ENABLED } from "../../lib/aiFeatures";
import { PREFECTURE_BY_SLUG } from "../../lib/prefectures";
import type { RestaurantRegionCounts, RestaurantReviewSample } from "../../types";
import SentimentBadge from "../restaurants/SentimentBadge";

// 곳 수가 많은 순으로 보여 줄 음식 종류 수
const CATEGORY_LIMIT = 8;
// 후기가 흐르는 빠르기: 후기 카드 하나(높이 약 200px)가 지나가는 시간(초)
const FLOW_SECONDS_PER_REVIEW = 6;

const FEATURES: Array<{ icon: LucideIcon; text: string }> = [
  { icon: MapIcon, text: "지도에서 지역별 분포 보기" },
  { icon: LayoutGrid, text: "라멘·우동·이자카야처럼 음식 종류별로 보기" },
  { icon: MessageSquareText, text: "다녀온 사람의 후기 확인하기" }
];

interface ReviewSampleCardProps {
  sample: RestaurantReviewSample;
  // 끊김 없이 흐르게 이어 붙인 두 번째 목록의 카드. 화면 읽기 프로그램과 Tab 이동에서 뺀다
  duplicate: boolean;
}

// 후기 카드: 식당 이름(식당 둘러보기의 식당 정보로 이동), 지역·음식 종류, 평가, 후기 문장.
// 원문 게시글 링크는 원문 주소를 보내 주는 서버(개발용)에서만 단다
function ReviewSampleCard({ sample, duplicate }: ReviewSampleCardProps) {
  const slug = sample.prefecture.toLowerCase();
  const tabIndex = duplicate ? -1 : undefined;

  return (
    <article className="main-restaurant-sample" aria-hidden={duplicate || undefined}>
      <div className="main-restaurant-sample-head">
        <div>
          <h3>
            <Link to={`/restaurants/${slug}/${sample.restaurant_id}`} tabIndex={tabIndex}>
              {sample.name}
            </Link>
          </h3>
          <p>
            {PREFECTURE_BY_SLUG.get(slug)!.label} · {sample.category}
          </p>
        </div>
        <SentimentBadge sentiment={sample.sentiment} />
      </div>
      <p className="main-restaurant-sample-text">{sample.text}</p>
      {sample.post_url ? (
        <a className="restaurants-post-link" href={sample.post_url} target="_blank" rel="noreferrer" tabIndex={tabIndex}>
          원문 게시글 보기
          <ExternalLink aria-hidden="true" />
        </a>
      ) : null}
    </article>
  );
}

// 메인 화면의 식당 둘러보기 소개: 전체·음식 종류별 곳 수, 할 수 있는 것, 무작위 후기
export default function RestaurantShowcase() {
  const [counts, setCounts] = useState<RestaurantRegionCounts | null>(null);
  const [samples, setSamples] = useState<RestaurantReviewSample[] | null>(null);

  // 곳 수는 소개를 돕는 숫자라, 불러오지 못하면 숫자 없이 문장과 버튼만 보여 준다
  useEffect(() => {
    const controller = new AbortController();
    getRestaurantRegionCounts(controller.signal).then(setCounts, () => undefined);
    return () => controller.abort();
  }, []);

  // 후기는 메인 화면을 열 때마다 무작위로 받아 온다. 불러오지 못하면 후기 칸을 보여 주지 않는다
  useEffect(() => {
    const controller = new AbortController();
    listRestaurantReviewSamples(controller.signal).then(setSamples, () => undefined);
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
            {total === null ? "이에요." : ` ${total.toLocaleString("ko-KR")}곳이에요.`}
            {AI_ENABLED ? " AI 추천 일정의 식사 장소도 이 식당들에서 골라요." : null}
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

      {samples ? (
        <div className="main-restaurants-samples">
          {/* 같은 목록을 두 번 이어 붙여 흘린다. 절반만큼 올라가면 처음과 같은 모습이 되어 끊김 없이 돈다 */}
          <div className="main-restaurants-flow">
            <div
              className="main-restaurants-flow-track"
              style={{ animationDuration: `${samples.length * FLOW_SECONDS_PER_REVIEW}s` }}
            >
              {[false, true].map((duplicate) =>
                samples.map((sample) => (
                  <ReviewSampleCard key={`${duplicate}-${sample.restaurant_id}`} sample={sample} duplicate={duplicate} />
                ))
              )}
            </div>
          </div>
          <p className="main-restaurants-note">후기는 원문을 읽기 쉽게 다듬어 보여 줘요.</p>
        </div>
      ) : null}
    </section>
  );
}
