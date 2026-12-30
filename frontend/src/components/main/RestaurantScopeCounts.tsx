import { useEffect, useRef, useState } from "react";
import { Coffee, Utensils, Wine } from "lucide-react";

// 큰 범위 소개. 범위 이름은 DB의 종류 범위와 같다
const SCOPES = [
  { scope: "식당", description: "라멘, 스시, 야키니쿠처럼 식사하러 가는 곳", Icon: Utensils },
  { scope: "이자카야·바", description: "이자카야, 야키토리, 바처럼 술과 함께 즐기는 곳", Icon: Wine },
  { scope: "카페·디저트", description: "커피와 디저트, 빵을 즐기는 곳", Icon: Coffee }
];

// 곳 수를 0부터 세는 시간(ms)
const COUNT_UP_MS = 1200;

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

interface RestaurantScopeCountsProps {
  // 큰 범위별 곳 수. 받기 전이거나 불러오지 못했으면 null이고, 숫자 없이 소개만 보여 준다
  counts: Record<string, number> | null;
}

// 메인 화면 식당 칸의 큰 범위별 곳 수 카드. 카드가 처음 화면에 보일 때 한 번 0부터 센다
export default function RestaurantScopeCounts({ counts }: RestaurantScopeCountsProps) {
  const listRef = useRef<HTMLUListElement>(null);
  const [seen, setSeen] = useState(false);
  const progress = useCountUpProgress(counts !== null && seen);

  // 카드가 절반 넘게 보이면 세기 시작하고 더 지켜보지 않는다
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { threshold: 0.5 }
    );
    observer.observe(listRef.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <ul className="main-restaurants-scopes" ref={listRef}>
      {SCOPES.map(({ scope, description, Icon }) => (
        <li key={scope} className="main-restaurants-scope">
          <span className="main-restaurants-scope-icon" aria-hidden="true">
            <Icon />
          </span>
          <div className="main-restaurants-scope-body">
            <p className="main-restaurants-scope-name">
              {scope}
              {counts ? (
                <span className="main-restaurants-scope-count">
                  {Math.round(counts[scope] * progress).toLocaleString("ko-KR")}곳
                </span>
              ) : null}
            </p>
            <p className="main-restaurants-scope-description">{description}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
