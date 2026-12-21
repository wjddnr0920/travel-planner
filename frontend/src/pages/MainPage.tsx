import { useEffect, useRef } from "react";
import { Check, Plane } from "lucide-react";
import { useLocation } from "react-router-dom";

import { AiSoonBadge } from "../components/AiSoon";
import DestinationSearch from "../components/main/DestinationSearch";
import HowItWorks from "../components/main/HowItWorks";
import MainFooter from "../components/main/MainFooter";
import PlanningModes from "../components/main/PlanningModes";
import RecentTrips from "../components/main/RecentTrips";
import RestaurantShowcase from "../components/main/RestaurantShowcase";
import SchedulePreview from "../components/main/SchedulePreview";
import { usePageTitle } from "../lib/pageTitle";

// 지역 찾기 아래에 두는 핵심 기능 세 가지
const HERO_POINTS = [
  { text: "관광지 근처 식당 찾기" },
  { text: "AI로 동선 최적화하기", ai: true },
  { text: "대중교통 소요 시간·요금 확인하기" }
];

interface MainPageProps {
  // 고른 도도부현(한국어 이름)으로 여행 정보 입력을 시작한다
  onSelectDestination: (prefecture: string) => void;
}

// 메인 화면(/): 서비스 소개와 지역 찾기, 최근 여행(로그인했을 때), 만드는 과정과 두 가지 방법, 식당 둘러보기
export default function MainPage({ onSelectDestination }: MainPageProps) {
  const location = useLocation();
  const searchInputRef = useRef<HTMLInputElement>(null);
  usePageTitle();

  // 상단 메뉴의 "만드는 과정"(/#how)으로 오면 그 섹션으로 옮긴다
  useEffect(() => {
    if (location.hash) {
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
    }
  }, [location.hash, location.key]);

  // 두 가지 방법의 시작 버튼: 히어로의 지역 검색창을 화면 가운데로 옮기고 커서를 둔다
  function focusDestinationSearch() {
    const input = searchInputRef.current!;
    input.scrollIntoView({ block: "center" });
    input.focus({ preventScroll: true });
  }

  return (
    <>
      <main className="main-page">
        <section className="main-hero" aria-labelledby="main-hero-title">
          <div className="main-hero-copy">
            <div className="main-hero-intro">
              <p className="main-eyebrow">
                <Plane aria-hidden="true" />
                JAPAN TRIP PLANNER
              </p>
              {/* 좁은 화면에서는 줄바꿈을 숨겨 글이 자연스럽게 이어지게 한다 */}
              <h1 id="main-hero-title">
                식당까지 챙긴 일본 여행 일정,{" "}
                <br className="main-hero-break" />
                대중교통 시간표로 받아 보세요
              </h1>
              <p className="main-hero-lead">
                관광지 동선에 맞춰 한국인 여행자가 다녀온 식당에서 점심·저녁을 고르고, 실제 대중교통 경로로 이동 시간까지
                계산해 일차별 시간표를 만들어 드려요.
              </p>
            </div>
            <DestinationSearch onSelect={onSelectDestination} inputRef={searchInputRef} />
            <ul className="main-hero-points">
              {HERO_POINTS.map(({ text, ai }) => (
                <li key={text}>
                  <Check aria-hidden="true" />
                  {text}
                  {ai ? <AiSoonBadge /> : null}
                </li>
              ))}
            </ul>
          </div>
          <SchedulePreview />
        </section>

        <RecentTrips />
        <HowItWorks />
        <PlanningModes onStart={focusDestinationSearch} />
        <RestaurantShowcase />
      </main>
      <MainFooter />
    </>
  );
}
