import { useEffect, useState } from "react";
import { ArrowLeft, Clock, ExternalLink, Frown, MapPin, Meh, Smile } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { getRestaurantDetail } from "../../api";
import { OPENING_WEEKDAYS, SENTIMENTS, SENTIMENT_TONE, describeOpeningDay } from "../../lib/restaurantBrowse";
import type { RestaurantDetail, RestaurantSentiment } from "../../types";
import RestaurantStats from "./RestaurantStats";

const SENTIMENT_ICON = { 만족: Smile, 보통: Meh, 불만족: Frown };

type DetailLoad =
  | { status: "loading" }
  | { status: "loaded"; data: RestaurantDetail }
  | { status: "failed"; message: string };

function SentimentBadge({ sentiment }: { sentiment: RestaurantSentiment }) {
  const Icon = SENTIMENT_ICON[sentiment];
  return (
    <span className={`restaurants-review-badge restaurants-sentiment--${SENTIMENT_TONE[sentiment]}`}>
      <Icon aria-hidden="true" />
      {sentiment}
    </span>
  );
}

// 식당 정보 본문: 종류·이름·게시글 수, 주소, 요일별 영업시간, Google 지도 링크, 후기
function RestaurantDetailView({ detail }: { detail: RestaurantDetail }) {
  const reviews = detail.posts.filter((post) => post.sentiment !== null);
  const sentimentCounts = Object.fromEntries(
    SENTIMENTS.map((sentiment) => [sentiment, reviews.filter((post) => post.sentiment === sentiment).length])
  ) as Record<RestaurantSentiment, number>;
  const dayByNumber = new Map(detail.opening_hours.map((day) => [day.day_of_week, day]));
  // 영업시간을 하나도 모르면 요일마다 적지 않고 한 줄로 알린다
  const hoursUnknown = detail.opening_hours.every((day) => day.status === "unknown");

  return (
    <>
      <article className="restaurants-detail" aria-labelledby="restaurants-detail-title">
        <div className="restaurants-detail-head">
          <span className="restaurants-detail-category">{detail.category}</span>
          <h2 id="restaurants-detail-title">{detail.name}</h2>
          <RestaurantStats postCount={detail.posts.length} reviewCount={reviews.length} sentimentCounts={sentimentCounts} />
        </div>

        <div className="restaurants-detail-info">
          <div className="restaurants-info-row">
            <span className="restaurants-info-icon" aria-hidden="true">
              <MapPin />
            </span>
            <div className="restaurants-info-body">
              <p className="restaurants-info-label">주소</p>
              <p className="restaurants-info-text">{detail.address}</p>
            </div>
          </div>
          <div className="restaurants-info-row">
            <span className="restaurants-info-icon" aria-hidden="true">
              <Clock />
            </span>
            <div className="restaurants-info-body">
              <p className="restaurants-info-label">영업시간</p>
              {hoursUnknown ? (
                <p className="restaurants-info-text">영업시간 정보가 없어요.</p>
              ) : (
                <>
                  <dl className="restaurants-hours">
                    {OPENING_WEEKDAYS.map(([day, name]) => (
                      <div key={day} className="restaurants-hours-row">
                        <dt>{name}</dt>
                        <dd>{describeOpeningDay(dayByNumber.get(day)!)}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="restaurants-hours-note">Google 지도에 등록된 영업시간이에요.</p>
                </>
              )}
            </div>
          </div>
        </div>

        <a className="restaurants-google-link" href={detail.google_map_url} target="_blank" rel="noopener noreferrer">
          Google 지도에서 보기
          <ExternalLink aria-hidden="true" />
        </a>
      </article>

      <section className="restaurants-reviews" aria-labelledby="restaurants-reviews-title">
        {reviews.length > 0 ? (
          <>
            <div className="restaurants-reviews-head">
              <h3 id="restaurants-reviews-title">후기 {reviews.length}개</h3>
              <p>후기는 원문을 읽기 쉽게 다듬어 보여 주고, 원문 게시글 링크를 함께 달아요.</p>
            </div>
            {reviews.map((post) => (
              <article key={post.post_url} className="restaurants-review">
                <SentimentBadge sentiment={post.sentiment!} />
                <p className="restaurants-review-text">{post.text}</p>
                <a className="restaurants-post-link" href={post.post_url} target="_blank" rel="noopener noreferrer">
                  원문 게시글 보기
                  <ExternalLink aria-hidden="true" />
                </a>
              </article>
            ))}
          </>
        ) : (
          <>
            <h3 id="restaurants-reviews-title">후기</h3>
            <div className="restaurants-no-review">
              <p className="restaurants-no-review-title">아직 후기가 없어요</p>
              <p className="restaurants-no-review-text">
                이 식당이 나온 게시글은 있지만, 맛이나 분위기를 평가한 내용은 없어요.
              </p>
              {detail.posts.map((post, index) => (
                <a
                  key={post.post_url}
                  className="restaurants-post-link"
                  href={post.post_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {detail.posts.length > 1 ? `원문 게시글 ${index + 1} 보기` : "원문 게시글 보기"}
                  <ExternalLink aria-hidden="true" />
                </a>
              ))}
            </div>
          </>
        )}
      </section>
    </>
  );
}

interface RestaurantDetailPanelProps {
  restaurantId: string;
  // 지금 지역 화면의 도도부현 이름(영문 소문자)
  prefectureSlug: string;
}

// 지역 화면에서 목록 자리에 여는 식당 정보. 다른 지역 식당이면 그 지역 화면으로 옮긴다
export default function RestaurantDetailPanel({ restaurantId, prefectureSlug }: RestaurantDetailPanelProps) {
  const navigate = useNavigate();
  const [load, setLoad] = useState<DetailLoad>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    getRestaurantDetail(restaurantId, controller.signal)
      .then((data) => {
        const slug = data.prefecture.toLowerCase();
        if (slug !== prefectureSlug) {
          navigate(`/restaurants/${slug}/${restaurantId}`, { replace: true });
          return;
        }
        setLoad({ status: "loaded", data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoad({ status: "failed", message: error instanceof Error ? error.message : "식당 정보를 불러오지 못했어요." });
      });
    return () => controller.abort();
  }, [restaurantId, prefectureSlug, navigate]);

  return (
    <section className="restaurants-detail-panel" aria-label="식당 정보">
      <Link className="restaurants-back" to={`/restaurants/${prefectureSlug}`}>
        <ArrowLeft aria-hidden="true" />
        목록으로
      </Link>
      {load.status === "loading" ? (
        <p className="restaurants-status" aria-busy="true">
          식당 정보를 불러오고 있어요.
        </p>
      ) : null}
      {load.status === "failed" ? (
        <p className="restaurants-status" role="alert">
          {load.message}
        </p>
      ) : null}
      {load.status === "loaded" ? <RestaurantDetailView detail={load.data} /> : null}
    </section>
  );
}
