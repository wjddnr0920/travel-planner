import { useEffect, useState } from "react";
import { ArrowLeft, Clock, ExternalLink, MapPin } from "lucide-react";
import { Link, Navigate } from "react-router-dom";

import { getRestaurantDetail } from "../../api";
import { OPENING_WEEKDAYS, SENTIMENTS, describeOpeningDay } from "../../lib/restaurantBrowse";
import type { PlacePhoto, RestaurantDetail, RestaurantSentiment } from "../../types";
import { PhotoCredit, PhotoViewerProvider, usePhotoViewer } from "../PhotoViewer";
import ReloadButton from "../ReloadButton";
import RestaurantStats from "./RestaurantStats";
import SentimentBadge from "./SentimentBadge";

type DetailLoad =
  | { status: "loading" }
  | { status: "loaded"; data: RestaurantDetail }
  | { status: "failed"; message: string };

// 식당 정보를 불러온다. 식당이 바뀌거나 reload를 부르면 다시 불러오고, 정보를 열지 않았으면(null) 불러오지 않는다
export function useRestaurantDetail(restaurantId: string | null): { load: DetailLoad; reload: () => void } {
  const [load, setLoad] = useState<DetailLoad>({ status: "loading" });
  // 다시 불러올 때마다 늘린다
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (restaurantId === null) {
      return;
    }
    const controller = new AbortController();
    setLoad({ status: "loading" });
    getRestaurantDetail(restaurantId, controller.signal)
      .then((data) => setLoad({ status: "loaded", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoad({ status: "failed", message: error instanceof Error ? error.message : "식당 정보를 불러오지 못했어요." });
      });
    return () => controller.abort();
  }, [restaurantId, attempt]);

  return { load, reload: () => setAttempt((count) => count + 1) };
}

// 식당 정보 맨 위 사진: 카드 폭을 채운 사진과 왼쪽 아래 출처. 사진을 누르면 크게 보기 창을 연다
function RestaurantPhoto({ name, photo }: { name: string; photo: PlacePhoto }) {
  const openPhoto = usePhotoViewer();

  return (
    <figure className="restaurants-detail-photo">
      <button
        type="button"
        className="restaurants-detail-photo-open"
        aria-label={`${name} 사진 크게 보기`}
        onClick={() => openPhoto(name, photo)}
      >
        <img src={photo.large_url} alt="" />
      </button>
      <figcaption className="restaurants-detail-photo-credit">
        <PhotoCredit photo={photo} />
      </figcaption>
    </figure>
  );
}

// 식당 정보 본문: 사진, 종류·이름·게시글 수, 주소, 요일별 영업시간, Google 지도 링크, 후기.
// 식당 고르기 창과 여행의 식당 둘러보기(compact)는 후기를 바로 보도록 사진을 낮추고, 후기를 이름 바로 아래에 둔 뒤 주소·영업시간·Google 지도를 둔다
function RestaurantDetailView({ detail, compact }: { detail: RestaurantDetail; compact: boolean }) {
  const reviews = detail.posts.filter((post) => post.sentiment !== null);
  const sentimentCounts = Object.fromEntries(
    SENTIMENTS.map((sentiment) => [sentiment, reviews.filter((post) => post.sentiment === sentiment).length])
  ) as Record<RestaurantSentiment, number>;
  const dayByNumber = new Map(detail.opening_hours.map((day) => [day.day_of_week, day]));
  // 영업시간을 하나도 모르면 요일마다 적지 않고 한 줄로 알린다
  const hoursUnknown = detail.opening_hours.every((day) => day.status === "unknown");

  const top = (
    <>
      {detail.photo ? <RestaurantPhoto name={detail.name} photo={detail.photo} /> : null}
      <div className="restaurants-detail-head">
        <span className="restaurants-detail-category">{detail.category}</span>
        <h2 id="restaurants-detail-title">{detail.name}</h2>
        <RestaurantStats postCount={detail.posts.length} reviewCount={reviews.length} sentimentCounts={sentimentCounts} />
      </div>
    </>
  );

  const info = (
    <>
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
    </>
  );

  const reviewSection = (
    <section className="restaurants-reviews" aria-labelledby="restaurants-reviews-title">
      {reviews.length > 0 ? (
        <>
          <div className="restaurants-reviews-head">
            <h3 id="restaurants-reviews-title">후기 {reviews.length}개</h3>
            <p>후기는 원문을 읽기 쉽게 다듬어 보여 줘요.</p>
          </div>
          {/* 원문 게시글 링크는 원문 주소를 보내 주는 서버(개발용)에서만 단다 */}
          {reviews.map((post, index) => (
            <article key={index} className="restaurants-review">
              <SentimentBadge sentiment={post.sentiment!} />
              <p className="restaurants-review-text">{post.text}</p>
              {post.post_url ? (
                <a className="restaurants-post-link" href={post.post_url} target="_blank" rel="noopener noreferrer">
                  원문 게시글 보기
                  <ExternalLink aria-hidden="true" />
                </a>
              ) : null}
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
            {detail.posts.map((post, index) =>
              post.post_url ? (
                <a key={index} className="restaurants-post-link" href={post.post_url} target="_blank" rel="noopener noreferrer">
                  {detail.posts.length > 1 ? `원문 게시글 ${index + 1} 보기` : "원문 게시글 보기"}
                  <ExternalLink aria-hidden="true" />
                </a>
              ) : null
            )}
          </div>
        </>
      )}
    </section>
  );

  if (compact) {
    return (
      <>
        <article className="restaurants-detail is-compact" aria-labelledby="restaurants-detail-title">
          {top}
        </article>
        {reviewSection}
        <article className="restaurants-detail is-compact" aria-label="주소와 영업시간">
          {info}
        </article>
      </>
    );
  }

  return (
    <>
      <article className="restaurants-detail" aria-labelledby="restaurants-detail-title">
        {top}
        {info}
      </article>
      {reviewSection}
    </>
  );
}

interface RestaurantDetailContentProps {
  // useRestaurantDetail이 불러온 식당 정보
  load: DetailLoad;
  onReload: () => void;
  // 식당 고르기 창과 여행의 식당 둘러보기
  compact?: boolean;
}

// 식당 정보를 불러오는 중, 불러온 식당 정보, 불러오지 못한 이유와 [다시 불러오기]
export function RestaurantDetailContent({ load, onReload, compact = false }: RestaurantDetailContentProps) {
  if (load.status === "loading") {
    return (
      <p className="restaurants-status" aria-busy="true">
        식당 정보를 불러오고 있어요.
      </p>
    );
  }
  if (load.status === "failed") {
    return (
      <div className="restaurants-status" role="alert">
        <p>{load.message}</p>
        <ReloadButton onClick={onReload} />
      </div>
    );
  }
  return <RestaurantDetailView detail={load.data} compact={compact} />;
}

interface RestaurantDetailPanelProps {
  restaurantId: string;
  // 지금 지역 화면의 도도부현 이름(영문 소문자)
  prefectureSlug: string;
  // 지금 지역 화면의 도도부현 이름(예: 오사카)
  prefectureLabel: string;
}

// 지역 화면에서 목록 자리에 여는 식당 정보. 다른 지역 식당이면 그 지역 화면으로 옮긴다
export default function RestaurantDetailPanel({ restaurantId, prefectureSlug, prefectureLabel }: RestaurantDetailPanelProps) {
  const { load, reload } = useRestaurantDetail(restaurantId);

  if (load.status === "loaded") {
    const slug = load.data.prefecture.toLowerCase();
    if (slug !== prefectureSlug) {
      return <Navigate to={`/restaurants/${slug}/${restaurantId}`} replace />;
    }
  }

  return (
    <section className="restaurants-detail-panel" aria-label="식당 정보">
      {/* 넓은 화면의 패널에서는 정보를 내려도 이 줄이 위에 붙어 있다 */}
      <div className="restaurants-detail-back">
        <Link className="restaurants-back" to={`/restaurants/${prefectureSlug}`}>
          <ArrowLeft aria-hidden="true" />
          {prefectureLabel} 식당 목록으로
        </Link>
      </div>
      <PhotoViewerProvider>
        <RestaurantDetailContent load={load} onReload={reload} />
      </PhotoViewerProvider>
    </section>
  );
}
