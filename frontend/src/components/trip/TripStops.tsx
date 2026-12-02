import type { ReactNode } from "react";
import { Utensils } from "lucide-react";

import hotelIcon from "../../assets/hotel.svg";
import planeArrivalIcon from "../../assets/plane-arrival.svg";
import planeDepartureIcon from "../../assets/plane-departure.svg";

// 하루 일정의 출발지·도착지 종류
export type AnchorKind = "arrival" | "departure" | "hotel";

export const ANCHOR_META: Record<AnchorKind, { label: string; icon: string }> = {
  arrival: { label: "입국 공항", icon: planeArrivalIcon },
  departure: { label: "출국 공항", icon: planeDepartureIcon },
  hotel: { label: "숙소", icon: hotelIcon }
};

// 그날의 출발지·도착지 종류. 첫날은 입국 공항에서 출발하고 마지막 날은 출국 공항에 도착하며, 그 밖에는 숙소다
export function dayAnchorKinds(day: number, lastDay: number): { start: AnchorKind; end: AnchorKind } {
  return {
    start: day === 1 ? "arrival" : "hotel",
    end: day === lastDay ? "departure" : "hotel"
  };
}

interface AnchorStopProps {
  kind: AnchorKind;
  // 직접 일정에서 아직 고르지 않았으면 null
  placeName: string | null;
}

// 하루 일정의 처음과 끝에 오는 숙소·공항
export function AnchorStop({ kind, placeName }: AnchorStopProps) {
  const meta = ANCHOR_META[kind];

  return (
    <li className="itinerary-stop-item itinerary-stop-item-anchor">
      <div className={`anchor-card anchor-card-${kind}`}>
        <div className="anchor-card-icon-wrap">
          <img className="anchor-card-icon" src={meta.icon} alt="" />
        </div>
        <div className="anchor-card-content">
          <p className="anchor-card-label">{meta.label}</p>
          <h4 className={`anchor-card-title ${placeName === null ? "is-unset" : ""}`.trim()}>{placeName ?? "미정"}</h4>
        </div>
      </div>
    </li>
  );
}

interface PlaceStopProps {
  // 지도 마커와 같은 순서 번호
  number: number;
  title: string;
  badge?: string;
  memo?: string | null;
  // 카드 아래쪽에 넣는 내용(예: 편집 컨트롤)
  children?: ReactNode;
}

// 순서 번호가 붙은 관광지
export function PlaceStop({ number, title, badge, memo, children }: PlaceStopProps) {
  return (
    <li className="itinerary-stop-item">
      <div className="stop-rail">
        <span className="stop-index">{number}</span>
        <span className="stop-line" />
      </div>
      <div className="stop-card">
        <div className="stop-card-body is-without-thumb">
          <div className="stop-card-content">
            <h4 className="stop-title">
              {title}
              {badge ? <span className="trip-badge">{badge}</span> : null}
            </h4>
            {memo ? <p className="stop-memo">{memo}</p> : null}
            {children}
          </div>
        </div>
      </div>
    </li>
  );
}

interface MealStopProps {
  title: string;
  memo?: string;
  // 제목 옆 표시(예: 고른 식당)
  badge?: string;
  // 메모 아래 안내(예: 기준 장소에서 먼 식당, 고른 식당을 유지하지 못한 이유)
  notes?: string[];
  // 카드 아래쪽에 넣는 내용(예: 편집 컨트롤)
  children?: ReactNode;
}

// 관광지 사이의 식사(동선·시간표의 식사, 직접 일정에 넣은 식당)
export function MealStop({ title, memo, badge, notes = [], children }: MealStopProps) {
  return (
    <li className="itinerary-stop-item">
      <div className="stop-rail">
        <span className="stop-index trip-meal-index">
          <Utensils aria-hidden="true" />
        </span>
        <span className="stop-line" />
      </div>
      <div className="stop-card trip-meal-card">
        <div className="stop-card-body is-without-thumb">
          <div className="stop-card-content">
            <h4 className="stop-title trip-meal-title">
              {title}
              {badge ? <span className="trip-badge">{badge}</span> : null}
            </h4>
            {memo ? <p className="stop-memo">{memo}</p> : null}
            {notes.map((note) => (
              <p key={note} className="trip-meal-note">
                {note}
              </p>
            ))}
            {children}
          </div>
        </div>
      </div>
    </li>
  );
}
