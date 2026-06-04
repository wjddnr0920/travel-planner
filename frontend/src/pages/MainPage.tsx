import { HERO_IMAGE_URL } from "../lib/plannerHelpers";

interface MainPageProps {
  onExplore: () => void;
}

export default function MainPage({ onExplore }: MainPageProps) {
  return (
    <main className="page-stack">
      <section className="hero">
        <img className="hero-image" src={HERO_IMAGE_URL} alt="산 풍경 위 프리미엄 숙소 전경" />
        <div className="hero-overlay" />
        <div className="hero-copy">
          <p className="eyebrow">Travel Planner</p>
          <h1>Book the best trip of your life</h1>
          <p className="hero-subtitle">
            감성은 트리플처럼, 일정 관리는 원더로그처럼. 여행 컨디션을 먼저 정리하고 바로 일정 보드에서 수정할 수
            있습니다.
          </p>
          <button type="button" className="hero-button" onClick={onExplore}>
            Explore & Plan
          </button>
        </div>
      </section>
    </main>
  );
}
