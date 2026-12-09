import { useEffect, useState } from "react";
import { Coffee, RotateCcw, Utensils, Wine } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";

import { getRestaurantRegionCounts } from "../../api";
import DestinationSearch from "../../components/main/DestinationSearch";
import MainFooter from "../../components/main/MainFooter";
import { PREFECTURE_BY_VALUE, PREFECTURE_ENGLISH_BY_CODE, REGION_DATA, toPrefectureSlug } from "../../lib/prefectures";
import type { RestaurantRegionCounts } from "../../types";

// 큰 범위 소개. 범위 이름은 DB의 종류 범위와 같다
const SCOPES = [
  { scope: "식당", description: "라멘, 스시, 야키니쿠처럼 식사하러 가는 곳", Icon: Utensils },
  { scope: "이자카야·바", description: "이자카야, 야키토리, 바처럼 술과 함께 즐기는 곳", Icon: Wine },
  { scope: "카페·디저트", description: "커피와 디저트, 빵을 즐기는 곳", Icon: Coffee }
];

// 식당이 이만큼 이상인 도도부현은 칩을 강조해 식당이 많은 곳이 한눈에 보이게 한다
const MANY_RESTAURANTS_MIN = 100;

// 큰 범위 곳 수를 0부터 세는 시간(ms)
const COUNT_UP_MS = 1200;

type CountsLoad =
  | { status: "loading" }
  | { status: "loaded"; data: RestaurantRegionCounts }
  | { status: "failed"; message: string };

function formatCount(count: number): string {
  return count.toLocaleString("ko-KR");
}

// 곳 수를 0부터 세어 올라간 비율(0~1). 시작하면 COUNT_UP_MS 동안 빠르게 올라가다 천천히 멈춘다
function useCountUpProgress(started: boolean): number {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!started) {
      return;
    }
    let frame = 0;
    const begin = performance.now();
    const step = (now: number) => {
      const elapsed = Math.min(1, (now - begin) / COUNT_UP_MS);
      setProgress(1 - (1 - elapsed) ** 3);
      if (elapsed < 1) {
        frame = requestAnimationFrame(step);
      }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [started]);

  return progress;
}

// 지방 하나: 지방 식당 수와 도도부현 칩. 식당이 없는 도도부현은 누를 수 없게 점선으로 둔다
function RegionCard({ region, counts }: { region: (typeof REGION_DATA)[number]; counts: RestaurantRegionCounts }) {
  const prefectures = region.prefectures.map((prefecture) => ({
    prefecture,
    count: counts.prefecture_counts[PREFECTURE_ENGLISH_BY_CODE[prefecture.code]] ?? 0
  }));
  const regionTotal = prefectures.reduce((sum, item) => sum + item.count, 0);
  const titleId = `restaurants-region-${region.id}`;

  return (
    <article className="restaurants-region-card" aria-labelledby={titleId}>
      <div className="restaurants-region-head">
        <h3 id={titleId}>{region.label}</h3>
        <p className="restaurants-region-total">{formatCount(regionTotal)}곳</p>
      </div>
      <ul className="restaurants-prefecture-chips">
        {prefectures.map(({ prefecture, count }) => (
          <li key={prefecture.code}>
            {count > 0 ? (
              <Link
                className={`restaurants-prefecture-chip ${count >= MANY_RESTAURANTS_MIN ? "is-many" : ""}`.trim()}
                to={`/restaurants/${toPrefectureSlug(prefecture)}`}
                aria-label={`${prefecture.label} 식당 ${formatCount(count)}곳`}
              >
                {prefecture.label}
                <span className="restaurants-prefecture-count">{formatCount(count)}</span>
              </Link>
            ) : (
              <span className="restaurants-prefecture-chip is-empty">
                {prefecture.label}
                <span className="restaurants-prefecture-count">0</span>
              </span>
            )}
          </li>
        ))}
      </ul>
    </article>
  );
}

// 식당 둘러보기 첫 화면(/restaurants): 큰 범위 소개와 지역 찾기, 지방별 도도부현 식당 수
export default function RestaurantRegionsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [load, setLoad] = useState<CountsLoad>({ status: "loading" });
  // 다시 시도할 때 늘려서 다시 불러온다
  const [attempt, setAttempt] = useState(0);

  // 열 때마다(위쪽 메뉴의 "식당 둘러보기"를 다시 눌러도) 맨 위에서 보여 준다. 앞 화면에서 내려간 만큼 내려간 채로 열리지 않게 한다
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.key]);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ status: "loading" });
    getRestaurantRegionCounts(controller.signal)
      .then((data) => setLoad({ status: "loaded", data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setLoad({ status: "failed", message: error instanceof Error ? error.message : "식당 수를 불러오지 못했어요." });
      });
    return () => controller.abort();
  }, [attempt]);

  // 검색에서 고른 도도부현(한국어 이름)의 지역 화면으로 간다
  function openPrefecture(value: string) {
    navigate(`/restaurants/${toPrefectureSlug(PREFECTURE_BY_VALUE.get(value)!)}`);
  }

  const counts = load.status === "loaded" ? load.data : null;
  const total = counts ? Object.values(counts.scope_counts).reduce((sum, count) => sum + count, 0) : null;
  // 큰 범위 곳 수는 받은 뒤 0부터 센다
  const scopeCountProgress = useCountUpProgress(counts !== null);

  return (
    <>
      <main className="restaurants-page">
        <section className="restaurants-hero" aria-labelledby="restaurants-hero-title">
          <div className="restaurants-hero-copy">
            <div className="restaurants-hero-intro">
              <p className="restaurants-eyebrow">RESTAURANTS</p>
              {/* 좁은 화면에서는 줄바꿈을 숨겨 글이 자연스럽게 이어지게 한다 */}
              <h1 id="restaurants-hero-title">
                한국인 여행자가 다녀온 식당,{" "}
                <br className="restaurants-hero-break" />
                지역부터 골라 보세요
              </h1>
              <p className="restaurants-hero-lead">
                커뮤니티에 올라온 방문 후기로 모은 일본 식당{total === null ? "" : ` ${formatCount(total)}곳`}이에요. 지역을
                고르면 지도와 함께 음식 종류별로 둘러보고, 후기도 읽을 수 있어요.
              </p>
            </div>
            <DestinationSearch variant="restaurants" onSelect={openPrefecture} />
          </div>

          <div className="restaurants-scopes">
            <p className="restaurants-scopes-title">이렇게 나눠서 보여 줘요</p>
            <ul className="restaurants-scope-list">
              {SCOPES.map(({ scope, description, Icon }) => (
                <li key={scope} className="restaurants-scope">
                  <span className="restaurants-scope-icon" aria-hidden="true">
                    <Icon />
                  </span>
                  <div className="restaurants-scope-body">
                    <p className="restaurants-scope-name">
                      {scope}
                      {counts ? (
                        <span className="restaurants-scope-count">
                          {formatCount(Math.round(counts.scope_counts[scope] * scopeCountProgress))}곳
                        </span>
                      ) : null}
                    </p>
                    <p className="restaurants-scope-description">{description}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="restaurants-regions" aria-labelledby="restaurants-regions-title">
          <div className="restaurants-section-head">
            <div className="restaurants-section-title">
              <h2 id="restaurants-regions-title">지방별 식당 수</h2>
              <p className="restaurants-section-lead">도도부현을 누르면 그 지역 식당을 지도와 함께 볼 수 있어요.</p>
            </div>
            <p className="restaurants-legend">
              <span className="restaurants-legend-swatch" aria-hidden="true" />
              {MANY_RESTAURANTS_MIN}곳 이상인 곳
            </p>
          </div>

          {load.status === "loading" ? (
            <p className="restaurants-status" aria-busy="true">
              식당 수를 불러오고 있어요.
            </p>
          ) : null}
          {load.status === "failed" ? (
            <div className="restaurants-status" role="alert">
              <p>{load.message}</p>
              <button type="button" className="restaurants-retry" onClick={() => setAttempt((count) => count + 1)}>
                <RotateCcw aria-hidden="true" />
                다시 불러오기
              </button>
            </div>
          ) : null}
          {counts ? (
            <div className="restaurants-region-grid">
              {REGION_DATA.map((region) => (
                <RegionCard key={region.id} region={region} counts={counts} />
              ))}
            </div>
          ) : null}
        </section>
      </main>
      <MainFooter />
    </>
  );
}
