import { useEffect, useState } from "react";
import { ArrowRight, Coffee, Utensils, Wine } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { getRestaurantRegionCounts } from "../../api";
import MainFooter from "../../components/main/MainFooter";
import { usePageTitle } from "../../lib/pageTitle";
import { NATION_AREA } from "../../lib/restaurantAreas";
import type { RestaurantRegionCounts } from "../../types";

// 큰 범위 소개. 범위 이름은 DB의 종류 범위와 같다
const SCOPES = [
  { scope: "식당", description: "라멘, 스시, 야키니쿠처럼 식사하러 가는 곳", Icon: Utensils },
  { scope: "이자카야·바", description: "이자카야, 야키토리, 바처럼 술과 함께 즐기는 곳", Icon: Wine },
  { scope: "카페·디저트", description: "커피와 디저트, 빵을 즐기는 곳", Icon: Coffee }
];

// 큰 범위 곳 수를 0부터 세는 시간(ms)
const COUNT_UP_MS = 1200;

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

// 식당 둘러보기 첫 화면(/restaurants): 소개와 큰 범위별 곳 수, 전국 식당 지도로 가는 버튼
export default function RestaurantRegionsPage() {
  usePageTitle("식당 둘러보기");
  const location = useLocation();
  const [counts, setCounts] = useState<RestaurantRegionCounts | null>(null);

  // 열 때마다(위쪽 메뉴의 "식당 둘러보기"를 다시 눌러도) 맨 위에서 보여 준다. 앞 화면에서 내려간 만큼 내려간 채로 열리지 않게 한다
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.key]);

  // 곳 수는 소개를 돕는 숫자라, 불러오지 못하면 숫자 없이 보여 준다
  useEffect(() => {
    const controller = new AbortController();
    getRestaurantRegionCounts(controller.signal).then(setCounts, () => undefined);
    return () => controller.abort();
  }, []);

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
                지도에서 골라 보세요
              </h1>
              <p className="restaurants-hero-lead">
                커뮤니티에 올라온 방문 후기로 모은 일본 식당{total === null ? "" : ` ${formatCount(total)}곳`}이에요. 지역과
                음식 종류를 골라 둘러보고, 후기도 읽을 수 있어요.
              </p>
            </div>
            <Link className="main-search-submit restaurants-map-link" to={`/restaurants/${NATION_AREA.slug}`}>
              지도에서 식당 보기
              <ArrowRight aria-hidden="true" />
            </Link>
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
      </main>
      <MainFooter />
    </>
  );
}
