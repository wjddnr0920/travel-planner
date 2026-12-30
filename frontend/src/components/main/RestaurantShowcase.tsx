import { useEffect, useState } from "react";
import { ArrowRight, ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";

import { getRestaurantRegionCounts, listRestaurantReviewSamples } from "../../api";
import { PREFECTURE_BY_SLUG } from "../../lib/prefectures";
import { NATION_AREA } from "../../lib/restaurantAreas";
import type { RestaurantRegionCounts, RestaurantReviewSample } from "../../types";
import SentimentBadge from "../restaurants/SentimentBadge";
import RestaurantScopeCounts from "./RestaurantScopeCounts";

// 후기가 흐르는 빠르기: 후기 카드 하나(높이 약 200px)가 지나가는 시간(초)
const FLOW_SECONDS_PER_REVIEW = 6;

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

// 메인 화면의 식당 둘러보기 소개: 전국 식당 지도로 가는 버튼, 무작위 후기, 큰 범위별 곳 수
export default function RestaurantShowcase() {
  const [counts, setCounts] = useState<RestaurantRegionCounts | null>(null);
  const [samples, setSamples] = useState<RestaurantReviewSample[] | null>(null);
  const [samplesFailed, setSamplesFailed] = useState(false);

  // 곳 수는 소개를 돕는 숫자라, 불러오지 못하면 숫자 없이 보여 준다
  useEffect(() => {
    const controller = new AbortController();
    getRestaurantRegionCounts(controller.signal).then(setCounts, () => undefined);
    return () => controller.abort();
  }, []);

  // 후기는 메인 화면을 열 때마다 무작위로 받아 온다. 불러오지 못하면 후기 칸을 보여 주지 않는다
  useEffect(() => {
    const controller = new AbortController();
    listRestaurantReviewSamples(controller.signal).then(setSamples, () => {
      if (!controller.signal.aborted) {
        setSamplesFailed(true);
      }
    });
    return () => controller.abort();
  }, []);

  const total = counts ? Object.values(counts.scope_counts).reduce((sum, count) => sum + count, 0) : null;

  return (
    <section id="restaurants" className="main-restaurants" aria-labelledby="main-restaurants-title">
      <div className="main-restaurants-copy">
        <div className="main-restaurants-intro">
          <p className="main-eyebrow">RESTAURANTS</p>
          {/* 좁은 화면에서는 줄바꿈을 숨겨 글이 자연스럽게 이어지게 한다 */}
          <h2 id="main-restaurants-title">
            한국인 여행자가 다녀온 식당,{" "}
            <br className="main-restaurants-break" />
            지도에서 골라 보세요
          </h2>
          <p className="main-restaurants-lead">
            커뮤니티에 올라온 방문 후기로 모은 일본 식당{total === null ? "" : ` ${total.toLocaleString("ko-KR")}곳`}이에요.
            지역과 음식 종류를 골라 둘러보고, 후기도 읽을 수 있어요.
          </p>
        </div>
        <Link className="main-search-submit main-restaurants-map-link" to={`/restaurants/${NATION_AREA.slug}`}>
          지도에서 식당 보기
          <ArrowRight aria-hidden="true" />
        </Link>
      </div>

      {/* 후기를 불러오는 동안에도 자리를 잡아 둔다. 나중에 칸이 생기면 아래 내용이 밀린다 */}
      {samplesFailed ? null : (
        <div className="main-restaurants-samples">
          <div className="main-restaurants-flow">
            {/* 같은 목록을 두 번 이어 붙여 흘린다. 절반만큼 올라가면 처음과 같은 모습이 되어 끊김 없이 돈다 */}
            {samples ? (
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
            ) : null}
          </div>
          <p className="main-restaurants-note">후기는 원문을 읽기 쉽게 다듬어 보여 줘요.</p>
        </div>
      )}

      <RestaurantScopeCounts counts={counts ? counts.scope_counts : null} />
    </section>
  );
}
