import { Bus, Check, MapPin, TrainFront, Utensils } from "lucide-react";

import { getPrefectureImages } from "../../lib/destinationImages";

type PreviewBlock =
  | { kind: "visit"; time: string; name: string; duration: string }
  | { kind: "meal"; time: string; meal: "점심" | "저녁"; name: string; duration: string }
  | { kind: "move"; vehicle: "train" | "bus"; route: string; duration: string };

// 실제로 만든 여행(오사카 2박 3일, 2026-12-18~20)의 2일차 시간표를 옮겨 적었다.
// 숙소에서 첫 관광지까지의 이동은 카드가 길어져 뺐다
const PREVIEW_BLOCKS: PreviewBlock[] = [
  { kind: "visit", time: "10:10", name: "후시미 이나리 신사", duration: "관람 1시간" },
  { kind: "move", vehicle: "train", route: "게이한 본선 → 시 버스 80번", duration: "30분" },
  { kind: "meal", time: "11:40", meal: "점심", name: "기요미즈 타테바", duration: "1시간 30분" },
  { kind: "visit", time: "13:10", name: "기요미즈데라", duration: "관람 3시간 30분" },
  { kind: "move", vehicle: "bus", route: "시내버스 207번", duration: "20분" },
  { kind: "visit", time: "17:00", name: "Gion", duration: "관람 1시간 20분" },
  { kind: "meal", time: "18:20", meal: "저녁", name: "Ramen Nishiki Sui", duration: "1시간 30분" },
  { kind: "move", vehicle: "train", route: "한큐 교토선 · 숙소까지", duration: "1시간 10분" }
];

const KYOTO_IMAGE_SRC = getPrefectureImages("kyoto")[0].url;

// 메인 히어로 오른쪽의 시간표 예시: 서비스가 만드는 결과(관광·식사·이동 시간표)를 실제 일정으로 보여 준다
export default function SchedulePreview() {
  return (
    <div className="main-preview">
      <div className="main-preview-photo">
        <img src={KYOTO_IMAGE_SRC} alt="교토 풍경" />
        <span className="main-preview-photo-badge">
          <span className="main-preview-photo-dot" aria-hidden="true" />
          교토 · Kyoto
        </span>
      </div>

      <div className="main-preview-card">
        <div className="main-preview-head">
          <div className="main-preview-title">
            <span className="main-preview-badge">실제로 만든 일정</span>
            <p className="main-preview-day">2일차 · 교토 당일치기</p>
            <p className="main-preview-date">12/19(토) · 오사카 2박 3일</p>
          </div>
          <ol className="main-preview-steps" aria-label="일정 만들기 단계">
            <li>
              <Check aria-hidden="true" />
              장소
            </li>
            <li>
              <Check aria-hidden="true" />
              동선
            </li>
            <li className="is-current" aria-current="step">
              시간표
            </li>
          </ol>
        </div>

        <ol className="main-preview-blocks" aria-label="2일차 시간표">
          {PREVIEW_BLOCKS.map((block) => {
            if (block.kind === "move") {
              return (
                <li key={block.route} className="main-preview-block main-preview-block--move">
                  <span className="main-preview-time" />
                  <span className="main-preview-icon">
                    {block.vehicle === "bus" ? <Bus aria-hidden="true" /> : <TrainFront aria-hidden="true" />}
                  </span>
                  <span className="main-preview-name">{block.route}</span>
                  <span className="main-preview-duration">{block.duration}</span>
                </li>
              );
            }
            return (
              <li key={block.name} className={`main-preview-block main-preview-block--${block.kind}`}>
                <span className="main-preview-time">{block.time}</span>
                <span className="main-preview-icon">
                  {block.kind === "meal" ? <Utensils aria-hidden="true" /> : <MapPin aria-hidden="true" />}
                </span>
                <span className="main-preview-name">
                  {block.kind === "meal" ? <span className="main-preview-meal">{block.meal}</span> : null}
                  {block.name}
                </span>
                <span className="main-preview-duration">{block.duration}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
