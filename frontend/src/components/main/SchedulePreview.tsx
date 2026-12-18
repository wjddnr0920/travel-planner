import { type ComponentType, useState } from "react";
import { BedDouble, Check, MapPin, PlaneLanding, TrainFront, Utensils } from "lucide-react";

import { getPrefectureImages } from "../../lib/destinationImages";

type Stage = "places" | "routes" | "schedule";

type AnchorItem = { kind: "anchor"; place: "airport" | "hotel"; name: string; label: string };

type PlaceItem = AnchorItem | { kind: "visit"; number: number; name: string; activity: string };

type RouteItem =
  | AnchorItem
  | { kind: "visit"; number: number; name: string }
  | { kind: "meal"; meal: "점심" | "저녁"; name: string; time: string };

type ScheduleItem =
  | { kind: "visit"; time: string; name: string; duration: string }
  | { kind: "meal"; time: string; meal: "점심" | "저녁"; name: string; duration: string }
  | { kind: "move"; route: string; duration: string };

// 이름은 일정 화면 제목 아래의 흐름 표시와 같다
const STAGES: Array<{ id: Stage; label: string }> = [
  { id: "places", label: "장소 확인" },
  { id: "routes", label: "동선 최적화" },
  { id: "schedule", label: "시간표 작성" }
];

// 실제로 만든 여행(도쿄 2박 3일, 2026-12-20~22)의 1일차를 단계별로 옮겨 적었다
const AIRPORT: AnchorItem = { kind: "anchor", place: "airport", name: "나리타 국제공항", label: "입국 공항" };
const HOTEL: AnchorItem = { kind: "anchor", place: "hotel", name: "Grids Tokyo Ueno Hotel&Hostel", label: "숙소" };

// 장소: AI가 고른 관광지와 할 일
const PLACE_ITEMS: PlaceItem[] = [
  AIRPORT,
  {
    kind: "visit",
    number: 1,
    name: "아키하바라 라디오회관",
    activity:
      "라디오회관 내부 각 층의 피규어·서브컬처·전자부품 매장을 층별로 둘러보고 쇼핑한 뒤, 인접한 아키하바라 중앙대로 일대 거리를 산책하며 전자상가 외관을 구경한다."
  },
  {
    kind: "visit",
    number: 2,
    name: "센소지",
    activity:
      "가미나리몬을 통과해 나카미세도리 상점가를 걸으며 전통 기념품과 거리를 구경하고, 센소지 본당과 오중탑 경내를 산책하며 외관 감상 및 참배를 진행한다."
  },
  {
    kind: "visit",
    number: 3,
    name: "도쿄 스카이트리",
    activity: "전망대인 덴보 데크에 입장하여 도쿄 시내의 야간 파노라마 전경을 감상하고, 하단 도쿄 소라마치 상업시설 내부를 둘러본다."
  },
  HOTEL
];

// 동선: 방문 순서와 그 사이에 넣은 식사(식사 시각은 어림)
const ROUTE_ITEMS: RouteItem[] = [
  AIRPORT,
  { kind: "meal", meal: "점심", name: "aun yushima", time: "12:30쯤" },
  { kind: "visit", number: 1, name: "아키하바라 라디오회관" },
  { kind: "visit", number: 2, name: "센소지" },
  { kind: "meal", meal: "저녁", name: "다이코쿠야 본점", time: "17:10쯤" },
  { kind: "visit", number: 3, name: "도쿄 스카이트리" },
  HOTEL
];

// 시간표: 관광·식사 시각과 대중교통 이동. 영업 중이면 도착하자마자 먹는 지금 규칙으로 계산한 시각이다
const SCHEDULE_ITEMS: ScheduleItem[] = [
  { kind: "move", route: "스카이 라이너 · 공항에서", duration: "1시간" },
  { kind: "meal", time: "12:00", meal: "점심", name: "aun yushima", duration: "1시간" },
  { kind: "visit", time: "13:00", name: "아키하바라 라디오회관", duration: "관람 1시간 50분" },
  { kind: "move", route: "쓰쿠바 익스프레스", duration: "30분" },
  { kind: "visit", time: "15:20", name: "센소지", duration: "관람 1시간" },
  { kind: "meal", time: "16:20", meal: "저녁", name: "다이코쿠야 본점", duration: "1시간" },
  { kind: "move", route: "Tobu Railway Express", duration: "20분" },
  { kind: "visit", time: "17:40", name: "도쿄 스카이트리", duration: "관람 2시간" },
  { kind: "move", route: "Tobu Railway Express → 긴자선 · 숙소까지", duration: "30분" }
];

const TOKYO_IMAGE_SRC = getPrefectureImages("tokyo")[0].url;

// 입국 공항·숙소 줄
function AnchorBlock({ item }: { item: AnchorItem }) {
  return (
    <li className="main-preview-block main-preview-block--stop main-preview-block--anchor">
      <span className="main-preview-icon">
        {item.place === "airport" ? <PlaneLanding aria-hidden="true" /> : <BedDouble aria-hidden="true" />}
      </span>
      <span className="main-preview-name">{item.name}</span>
      <span className="main-preview-duration">{item.label}</span>
    </li>
  );
}

function PlaceBlocks() {
  return (
    <>
      {PLACE_ITEMS.map((item) =>
        item.kind === "anchor" ? (
          <AnchorBlock key={item.name} item={item} />
        ) : (
          <li key={item.name} className="main-preview-block main-preview-block--stop">
            <span className="main-preview-icon main-preview-number">{item.number}</span>
            <span className="main-preview-name">
              {item.name}
              <span className="main-preview-activity">{item.activity}</span>
            </span>
          </li>
        )
      )}
    </>
  );
}

function RouteBlocks() {
  return (
    <>
      {ROUTE_ITEMS.map((item) => {
        if (item.kind === "anchor") {
          return <AnchorBlock key={item.name} item={item} />;
        }
        if (item.kind === "meal") {
          return (
            <li key={item.name} className="main-preview-block main-preview-block--stop main-preview-block--meal">
              <span className="main-preview-icon">
                <Utensils aria-hidden="true" />
              </span>
              <span className="main-preview-name">
                <span className="main-preview-meal">{item.meal}</span>
                {item.name}
              </span>
              <span className="main-preview-duration">{item.time}</span>
            </li>
          );
        }
        return (
          <li key={item.name} className="main-preview-block main-preview-block--stop">
            <span className="main-preview-icon main-preview-number">{item.number}</span>
            <span className="main-preview-name">{item.name}</span>
          </li>
        );
      })}
    </>
  );
}

function ScheduleBlocks() {
  return (
    <>
      {SCHEDULE_ITEMS.map((item) => {
        if (item.kind === "move") {
          return (
            <li key={item.route} className="main-preview-block main-preview-block--move">
              <span className="main-preview-time" />
              <span className="main-preview-icon">
                <TrainFront aria-hidden="true" />
              </span>
              <span className="main-preview-name">{item.route}</span>
              <span className="main-preview-duration">{item.duration}</span>
            </li>
          );
        }
        return (
          <li key={item.name} className={`main-preview-block main-preview-block--${item.kind}`}>
            <span className="main-preview-time">{item.time}</span>
            <span className="main-preview-icon">
              {item.kind === "meal" ? <Utensils aria-hidden="true" /> : <MapPin aria-hidden="true" />}
            </span>
            <span className="main-preview-name">
              {item.kind === "meal" ? <span className="main-preview-meal">{item.meal}</span> : null}
              {item.name}
            </span>
            <span className="main-preview-duration">{item.duration}</span>
          </li>
        );
      })}
    </>
  );
}

const STAGE_BLOCKS: Record<Stage, ComponentType> = {
  places: PlaceBlocks,
  routes: RouteBlocks,
  schedule: ScheduleBlocks
};

// 메인 히어로 오른쪽의 일정 예시: 장소 확인 → 동선 최적화 → 시간표 작성 순서로 만든 결과를 실제 일정으로 보여 준다.
// 단계 버튼을 누르면 그 단계의 결과로 바뀌고, 처음에는 최종 결과인 시간표를 보여 준다
export default function SchedulePreview() {
  const [stage, setStage] = useState<Stage>("schedule");

  return (
    <div className="main-preview">
      <div className="main-preview-photo">
        <img src={TOKYO_IMAGE_SRC} alt="도쿄 풍경" />
        <span className="main-preview-photo-badge">
          <span className="main-preview-photo-dot" aria-hidden="true" />
          도쿄 · Tokyo
        </span>
      </div>

      <div className="main-preview-card">
        <div className="main-preview-head">
          <div className="main-preview-title">
            <span className="main-preview-badge">실제로 만든 일정</span>
            <p className="main-preview-day">1일차 · 입국 날 도쿄 시내</p>
            <p className="main-preview-date">도쿄 2박 3일</p>
          </div>
          <div className="main-preview-steps" role="group" aria-label="일정 만들기 단계">
            {STAGES.map((item) => (
              <button
                key={item.id}
                type="button"
                className="main-preview-step"
                aria-pressed={stage === item.id}
                onClick={() => setStage(item.id)}
              >
                {stage === item.id ? null : <Check aria-hidden="true" />}
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* 세 단계 목록을 같은 자리에 겹쳐 두고 고른 단계만 보여 준다. 카드 높이가 가장 긴 목록에 맞춰져 단계를 바꿔도 그대로다 */}
        <div className="main-preview-stages">
          {STAGES.map((item) => {
            const Blocks = STAGE_BLOCKS[item.id];
            return (
              <ol
                key={item.id}
                className={`main-preview-blocks ${stage === item.id ? "" : "is-hidden"}`.trim()}
                aria-label={`1일차 ${item.label}`}
              >
                <Blocks />
              </ol>
            );
          })}
        </div>
      </div>
    </div>
  );
}
