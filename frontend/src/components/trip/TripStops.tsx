import { useId, type ReactNode } from "react";
import { ChevronDown, ExternalLink, Hourglass, TrainFront, Utensils } from "lucide-react";

import hotelIcon from "../../assets/hotel.svg";
import planeArrivalIcon from "../../assets/plane-arrival.svg";
import planeDepartureIcon from "../../assets/plane-departure.svg";

// 하루 일정의 블록. 장소·동선·시간표가 같은 블록을 쓴다: 왼쪽 원(번호·아이콘)과 오른쪽 카드.
// 카드에 펼칠 내용이 있으면 머리를 눌러 펼치고, 여러 블록을 함께 펼쳐 둘 수 있다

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

// 시간표의 시각과 머무는 시간(예: "13:40~16:10", "150분 관람")
export interface StopTime {
  range: string;
  length: string;
}

interface StopItemProps {
  kind: "place" | "meal" | AnchorKind;
  dot: ReactNode;
  // 시각 줄이 있으면 머리가 높아져 원을 그만큼 내린다
  timed?: boolean;
  // 아직 정하지 않은 블록(식당이 없는 식사)
  unset?: boolean;
  children: ReactNode;
}

function StopItem({ kind, dot, timed = false, unset = false, children }: StopItemProps) {
  const classes = ["trip-stop", `trip-stop--${kind}`, timed ? "has-time" : "", unset ? "is-unset" : ""];

  return (
    <li className={classes.filter(Boolean).join(" ")}>
      <div className="trip-stop-rail" aria-hidden="true">
        <span className="trip-stop-dot">{dot}</span>
      </div>
      <div className="trip-stop-body">{children}</div>
    </li>
  );
}

interface StopCardProps {
  // 제목 위의 작은 글(식사 종류와 시각, 출발지·도착지 종류)
  label?: string;
  title: string;
  unset?: boolean;
  badge?: string;
  time?: StopTime;
  // 접혀 있어도 늘 보이는 안내 줄
  notes?: ReactNode;
  open?: boolean;
  onToggle?: () => void;
  // 펼친 내용. 없으면 펼칠 수 없는 카드다
  children?: ReactNode;
}

function StopCard({ label, title, unset = false, badge, time, notes, open = false, onToggle, children }: StopCardProps) {
  const detailId = useId();
  const head = (
    <>
      <span className="trip-stop-head-text">
        {label ? <span className="trip-stop-label">{label}</span> : null}
        <span className={`trip-stop-title ${unset ? "is-unset" : ""}`.trim()}>
          {title}
          {badge ? <span className="trip-badge">{badge}</span> : null}
        </span>
        {time ? (
          <span className="trip-stop-time">
            <strong>{time.range}</strong> · {time.length}
          </span>
        ) : null}
      </span>
      {children ? <ChevronDown className="trip-stop-chevron" aria-hidden="true" /> : null}
    </>
  );

  return (
    <div className="trip-stop-card">
      {children ? (
        <button
          type="button"
          className="trip-stop-head"
          aria-expanded={open}
          aria-controls={open ? detailId : undefined}
          onClick={onToggle}
        >
          {head}
        </button>
      ) : (
        <div className="trip-stop-head">{head}</div>
      )}
      {notes ? <div className="trip-stop-notes">{notes}</div> : null}
      {children && open ? (
        <div className="trip-stop-detail" id={detailId}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

interface AnchorStopProps {
  kind: AnchorKind;
  // 직접 일정에서 아직 고르지 않았으면 null
  placeName: string | null;
  // 시간표의 출발·도착 시각(예: "11:00 출발")
  time?: string;
}

// 하루 일정의 처음과 끝에 오는 숙소·공항
export function AnchorStop({ kind, placeName, time }: AnchorStopProps) {
  const meta = ANCHOR_META[kind];

  return (
    <StopItem kind={kind} dot={<img src={meta.icon} alt="" />}>
      <StopCard label={time ? `${meta.label} · ${time}` : meta.label} title={placeName ?? "미정"} unset={placeName === null} />
    </StopItem>
  );
}

interface ExpandableStopProps {
  title: string;
  badge?: string;
  time?: StopTime;
  notes?: ReactNode;
  open: boolean;
  onToggle: () => void;
  // 펼친 내용(편집 컨트롤, 활동 설명). 없으면 펼칠 수 없다
  children?: ReactNode;
}

interface PlaceStopProps extends ExpandableStopProps {
  // 지도 마커와 같은 순서 번호
  number: number;
}

// 순서 번호가 붙은 관광지
export function PlaceStop({ number, time, ...card }: PlaceStopProps) {
  return (
    <StopItem kind="place" dot={number} timed={time !== undefined}>
      <StopCard time={time} {...card} />
    </StopItem>
  );
}

interface MealStopProps extends ExpandableStopProps {
  // 식사 종류와 시각(예: "점심 · 11:15쯤"). 직접 일정에 넣은 식당은 없다
  label?: string;
  // 식당을 정하지 않은 식사
  unset?: boolean;
}

// 관광지 사이의 식사(동선·시간표의 식사, 직접 일정에 넣은 식당)
export function MealStop({ time, unset = false, ...card }: MealStopProps) {
  return (
    <StopItem kind="meal" dot={<Utensils aria-hidden="true" />} timed={time !== undefined} unset={unset}>
      <StopCard time={time} unset={unset} {...card} />
    </StopItem>
  );
}

interface StopGapProps {
  kind: "move" | "wait";
  // 굵게 보여 주는 앞머리(예: "70분 이동")
  lead: string;
  badge?: string;
  text?: string;
  // 줄 끝의 길찾기 링크(새 탭). label은 화면 읽기 프로그램이 읽는 링크 이름
  directions?: { url: string; label: string };
  // 줄 아래에 붙이는 안내
  children?: ReactNode;
}

// 블록 사이의 한 줄: 시간표의 이동과 여유 시간
export function StopGap({ kind, lead, badge, text, directions, children }: StopGapProps) {
  const Icon = kind === "move" ? TrainFront : Hourglass;

  return (
    <li className="trip-stop-gap">
      <div className="trip-stop-rail" aria-hidden="true" />
      <div className="trip-stop-gap-body">
        <p className="trip-stop-gap-line">
          <Icon className="trip-stop-gap-icon" aria-hidden="true" />
          <span className="trip-stop-gap-lead">{lead}</span>
          {badge ? <span className="trip-badge">{badge}</span> : null}
          {text ? <span className="trip-stop-gap-text">{text}</span> : null}
          {directions ? (
            <a
              className="trip-stop-gap-link"
              href={directions.url}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={directions.label}
            >
              길찾기
              <ExternalLink aria-hidden="true" strokeWidth={2.4} />
            </a>
          ) : null}
        </p>
        {children}
      </div>
    </li>
  );
}
