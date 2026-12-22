import { useId, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import {
  CarTaxiFront,
  ChevronDown,
  Clock3,
  Coffee,
  ExternalLink,
  GripVertical,
  Hourglass,
  MapPin,
  TrainFront,
  Utensils,
  Wine,
  type LucideIcon
} from "lucide-react";

import hotelIcon from "../../assets/hotel.svg";
import planeArrivalIcon from "../../assets/plane-arrival.svg";
import planeDepartureIcon from "../../assets/plane-departure.svg";
import type { StopPhoto } from "../../lib/placePhotos";
import { formatMinutes } from "../../lib/tripFormat";
import type { FoodKind, PlacePhoto } from "../../types";
import { usePhotoViewer } from "../PhotoViewer";

// 하루 일정의 블록. 일정·시간표는 왼쪽 원(번호·아이콘)과 오른쪽 카드를 세로 줄로 잇고,
// 순서가 없는 곳(찜한 식당, AI가 뺀 곳)은 같은 카드에 종류 그림을 붙여 쌓는다.
// 일정에서는 원 아래 손잡이나 카드 머리를 잡고 끌어서 옮긴다.
// 카드에 펼칠 내용이 있으면 머리를 눌러 펼치고, 여러 블록을 함께 펼쳐 둘 수 있다.
// 펼칠 수 있는 카드는 글 맨 아래에 "자세히"(펼치면 "접기")를 둔다.
// 카드를 펼치거나 누르면 지도에 그 장소 핀을 표시한다(useOpenStops). 펼칠 내용이 없는 카드도 머리를 누를 수 있다.
// 관광지·식당·카페·바 카드는 머리 오른쪽 끝에 장소 사진을 두고, 사진을 누르면 크게 보기 창을 연다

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

// 끌어서 옮기는 블록에 붙이는 값(StopDragArea가 만든다)
export interface StopDragProps {
  ref: (element: HTMLElement | null) => void;
  style: CSSProperties;
  // 옮기는 중인지. 마우스로 끌면 놓일 자리만 빈 칸으로 남기고, 키보드로 옮기면 카드를 그대로 보여 준다
  dragging: "pointer" | "keyboard" | null;
  gripRef: (element: HTMLElement | null) => void;
  // 손잡이 단추: 마우스·터치와 키보드(스페이스로 잡고 화살표로 옮긴다)
  gripProps: HTMLAttributes<HTMLButtonElement>;
  // 카드 머리: 마우스·터치만. 누르면 그대로 펼쳐진다
  headProps: HTMLAttributes<HTMLElement>;
  // 손잡이 아래에 붙이는 말풍선
  guide?: ReactNode;
}

interface StopItemProps {
  kind: "place" | "meal" | AnchorKind;
  // 식사 블록의 먹고 마시는 곳 종류(원 색). 카페·바만 따로 칠한다
  food?: FoodKind;
  dot: ReactNode;
  // 시각 줄이 있으면 머리가 높아져 원을 그만큼 내린다
  timed?: boolean;
  // 아직 정하지 않은 블록(식당이 없는 식사)
  unset?: boolean;
  // 방금 넣은 블록이면 테두리로 눈에 띄게 한다
  fresh?: boolean;
  drag?: StopDragProps;
  children: ReactNode;
}

function StopItem({ kind, food, dot, timed = false, unset = false, fresh = false, drag, children }: StopItemProps) {
  const classes = [
    "trip-stop",
    `trip-stop--${kind}`,
    food && food !== "restaurant" ? `is-${food}` : "",
    timed ? "has-time" : "",
    unset ? "is-unset" : "",
    fresh ? "is-new" : "",
    drag?.dragging === "pointer" ? "is-dragging" : drag?.dragging === "keyboard" ? "is-lifted" : ""
  ];

  return (
    <li ref={drag?.ref} style={drag?.style} className={classes.filter(Boolean).join(" ")}>
      <div className="trip-stop-rail">
        <span className="trip-stop-dot" aria-hidden="true">
          {dot}
        </span>
        {drag ? (
          <button ref={drag.gripRef} type="button" className="trip-stop-grip" {...drag.gripProps}>
            <GripVertical aria-hidden="true" strokeWidth={2.6} />
          </button>
        ) : null}
        {drag?.guide}
      </div>
      <div className="trip-stop-body">{children}</div>
    </li>
  );
}

interface StopCardProps {
  // 머리 왼쪽의 종류 그림(순서 없이 쌓는 카드)
  icon?: ReactNode;
  // 제목 위의 작은 글(식사 종류와 시각, 출발지·도착지 종류)
  label?: string;
  title: string;
  // 제목 아래의 작은 글(찜한 식당의 종류, 동선에서 뺀 이유)
  subtitle?: string;
  unset?: boolean;
  badge?: string;
  time?: StopTime;
  // 머무는 시간(분). 일정의 들를 곳과 식사에 보여 준다
  stay?: number;
  // 접혀 있어도 늘 보이는 안내 줄
  notes?: ReactNode;
  // 머리 오른쪽의 장소 사진. 사진을 두지 않는 카드(숙소·공항)는 넘기지 않는다
  photo?: StopPhoto;
  // 사진 오른쪽 위에 얹는 단추(찜한 식당 칸의 찜 풀기 하트). 사진이 없으면 머리 오른쪽 위에 둔다
  photoCorner?: ReactNode;
  // 이름·작은 글 아래 카드 안의 단추(찜한 식당 칸의 일차에 넣기). 펼치거나 누를 수 없는 카드만 받는다(머리 글이 버튼이 아니다)
  footer?: ReactNode;
  open?: boolean;
  onToggle?: () => void;
  // 펼칠 내용이 없는 카드는 누르면 지도에 그 장소 핀을 표시한다(눌린 상태가 표시 중)
  selected?: boolean;
  onSelect?: () => void;
  // 머리를 잡고 끌 때 붙이는 값
  headProps?: HTMLAttributes<HTMLElement>;
  // 펼친 내용. 없으면 펼칠 수 없는 카드다
  children?: ReactNode;
}

function StopCard({
  icon,
  label,
  title,
  subtitle,
  unset = false,
  badge,
  time,
  stay,
  notes,
  photo,
  photoCorner,
  footer,
  headProps,
  open = false,
  onToggle,
  selected = false,
  onSelect,
  children
}: StopCardProps) {
  const detailId = useId();
  const text = (
    <>
      {label ? <span className="trip-stop-label">{label}</span> : null}
      <span className={`trip-stop-title ${unset ? "is-unset" : ""}`.trim()}>
        {title}
        {badge ? <span className="trip-badge">{badge}</span> : null}
      </span>
      {subtitle ? <span className="trip-stop-subtitle">{subtitle}</span> : null}
      {time ? (
        <span className="trip-stop-time">
          <strong>{time.range}</strong> · {time.length}
        </span>
      ) : null}
      {stay !== undefined ? (
        <span className="trip-stop-stay">
          <Clock3 aria-hidden="true" strokeWidth={2.2} />
          {formatMinutes(stay)}
        </span>
      ) : null}
    </>
  );

  const photoElement =
    photo === "loading" ? (
      <span className="trip-stop-photo is-loading" aria-hidden="true" />
    ) : photo ? (
      <StopPhotoButton title={title} photo={photo} />
    ) : null;

  return (
    <div className="trip-stop-card" data-tour="card">
      {/* 펼칠 수 있는 카드는 글 부분 버튼이 머리 전체를 덮어 머리 어디를 눌러도 펼친다. 사진 버튼은 그 위에 둔다.
          펼칠 내용이 없어도 지도에 핀을 표시할 수 있는 카드는 같은 버튼으로 누른다 */}
      <div className={`trip-stop-head ${photoCorner && !photoElement ? "has-corner" : ""}`.trim()} {...headProps}>
        {icon}
        {children ? (
          <button
            type="button"
            className="trip-stop-head-text trip-stop-toggle"
            aria-expanded={open}
            aria-controls={open ? detailId : undefined}
            onClick={onToggle}
          >
            {text}
            {/* 펼침·접힘은 aria-expanded로 읽으므로 이 글자는 읽지 않는다 */}
            <span className="trip-stop-more" aria-hidden="true">
              {open ? "접기" : "자세히"}
              <ChevronDown strokeWidth={2.2} />
            </span>
          </button>
        ) : onSelect ? (
          <button type="button" className="trip-stop-head-text trip-stop-toggle" aria-pressed={selected} onClick={onSelect}>
            {text}
          </button>
        ) : (
          <span className="trip-stop-head-text">
            {text}
            {footer ? <span className="trip-stop-footer">{footer}</span> : null}
          </span>
        )}
        {photoCorner && photoElement ? (
          <span className="trip-stop-photo-box">
            {photoElement}
            {photoCorner}
          </span>
        ) : (
          <>
            {photoElement}
            {photoCorner}
          </>
        )}
      </div>
      {notes ? <div className="trip-stop-notes">{notes}</div> : null}
      {children && open ? (
        <div className="trip-stop-detail" id={detailId}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

// 머리 오른쪽의 장소 사진. 누르면 크게 보기 창을 연다
function StopPhotoButton({ title, photo }: { title: string; photo: PlacePhoto }) {
  const openPhoto = usePhotoViewer();

  return (
    <button
      type="button"
      className="trip-stop-photo"
      aria-label={`${title} 사진 크게 보기`}
      onClick={() => openPhoto(title, photo)}
    >
      <img src={photo.small_url} alt="" draggable={false} />
    </button>
  );
}

interface AnchorStopProps {
  kind: AnchorKind;
  // 직접 일정에서 아직 고르지 않았으면 null
  placeName: string | null;
  // 시간표의 출발·도착 시각(예: "11:00 출발")
  time?: string;
  // 카드 아래의 가벼운 안내(예: 하루 끝 시각보다 늦은 숙소 도착)
  note?: string;
  // 누르면 지도에 그 핀을 표시한다. 정하지 않은 숙소·공항은 누를 수 없다
  selected?: boolean;
  onSelect?: () => void;
}

// 하루 일정의 처음과 끝에 오는 숙소·공항
export function AnchorStop({ kind, placeName, time, note, selected, onSelect }: AnchorStopProps) {
  const meta = ANCHOR_META[kind];

  return (
    <StopItem kind={kind} dot={<img src={meta.icon} alt="" />}>
      <StopCard
        label={time ? `${meta.label} · ${time}` : meta.label}
        title={placeName ?? "미정"}
        unset={placeName === null}
        notes={note ? <p className="trip-stop-notice is-check">{note}</p> : undefined}
        selected={selected}
        onSelect={onSelect}
      />
    </StopItem>
  );
}

interface ExpandableStopProps {
  title: string;
  badge?: string;
  time?: StopTime;
  stay?: number;
  notes?: ReactNode;
  photo?: StopPhoto;
  open: boolean;
  onToggle: () => void;
  // 펼칠 내용이 없을 때 누르면 지도에 그 핀을 표시한다
  selected?: boolean;
  onSelect?: () => void;
  // 펼친 내용(편집 컨트롤, 활동 설명). 없으면 펼칠 수 없다
  children?: ReactNode;
}

interface PlaceStopProps extends ExpandableStopProps {
  // 지도 마커와 같은 순서 번호
  number: number;
  fresh?: boolean;
  drag?: StopDragProps;
}

// 순서 번호가 붙은 관광지
export function PlaceStop({ number, time, fresh, drag, ...card }: PlaceStopProps) {
  return (
    <StopItem kind="place" dot={number} timed={time !== undefined} fresh={fresh} drag={drag}>
      <StopCard time={time} headProps={drag?.headProps} {...card} />
    </StopItem>
  );
}

// 먹고 마시는 곳의 그림: 식당은 식기, 카페는 커피잔, 바는 와인잔
const FOOD_ICONS: Record<FoodKind, LucideIcon> = {
  restaurant: Utensils,
  cafe: Coffee,
  bar: Wine
};

interface MealStopProps extends ExpandableStopProps {
  // 식사 종류와 시각(예: "점심 · 11:15쯤"). 카페·바는 음식 종류다
  label?: string;
  // 식당을 정하지 않은 식사
  unset?: boolean;
  // 식사(식당)인지, 들르는 카페·바인지
  food?: FoodKind;
  fresh?: boolean;
  drag?: StopDragProps;
}

// 먹고 마시는 곳: 점심·저녁, 들르는 카페·바
export function MealStop({ time, unset = false, food = "restaurant", fresh, drag, ...card }: MealStopProps) {
  const Icon = FOOD_ICONS[food];

  return (
    <StopItem
      kind="meal"
      food={food}
      dot={<Icon aria-hidden="true" />}
      timed={time !== undefined}
      unset={unset}
      fresh={fresh}
      drag={drag}
    >
      <StopCard time={time} unset={unset} headProps={drag?.headProps} {...card} />
    </StopItem>
  );
}

// 순서 없이 쌓는 카드의 종류: 관광지, 먹고 마시는 곳(식당·카페·바)
type CollectedKind = "attraction" | FoodKind;

const COLLECTED_ICONS: Record<CollectedKind, LucideIcon> = {
  attraction: MapPin,
  ...FOOD_ICONS
};

interface CollectedStopProps {
  kind: CollectedKind;
  title: string;
  badge?: string;
  photo?: StopPhoto;
  // 이름 아래의 작은 글(음식 종류, 동선에서 뺀 이유)
  subtitle?: string;
  // 카드 오른쪽의 버튼(동선에서 뺀 곳: 다시 넣기)
  action?: ReactNode;
  // 카드 안의 단추: 사진 오른쪽 위, 이름 아래(찜한 식당 칸의 찜 풀기 하트, 일차에 넣기)
  photoCorner?: ReactNode;
  footer?: ReactNode;
}

// 찜한 식당과 동선에서 뺀 곳. 순서가 없어 번호·세로 줄 없이 왼쪽에 종류 그림을 두고, 펼치지 않는다
export function CollectedStop({ kind, action, ...card }: CollectedStopProps) {
  const Icon = COLLECTED_ICONS[kind];
  const classes = [
    "trip-collected",
    `trip-collected--${kind}`,
    kind !== "attraction" ? "is-food" : "",
    action ? "has-action" : ""
  ];

  return (
    <li className={classes.filter(Boolean).join(" ")}>
      <StopCard
        icon={
          <span className="trip-collected-icon" aria-hidden="true">
            <Icon />
          </span>
        }
        {...card}
      />
      {action}
    </li>
  );
}

// 이동, 택시 시간을 쓴 이동(대중교통이 없는 구간), 여유 시간
type GapKind = "move" | "taxi" | "wait";

const GAP_ICONS: Record<GapKind, LucideIcon> = { move: TrainFront, taxi: CarTaxiFront, wait: Hourglass };

interface StopGapProps {
  kind: GapKind;
  // 굵게 보여 주는 앞머리(예: "70분 이동")
  lead: string;
  badge?: string;
  text?: string;
  // 길찾기 왼쪽에 줄을 맞춰 보여 주는 1인 요금(예: "¥1,670")
  fare?: string;
  // 줄 끝의 길찾기 링크(새 탭). label은 화면 읽기 프로그램이 읽는 링크 이름
  directions?: { url: string; label: string };
  // 줄 아래에 붙이는 안내
  children?: ReactNode;
}

// 블록 사이의 한 줄: 시간표의 이동과 여유 시간
export function StopGap({ kind, lead, badge, text, fare, directions, children }: StopGapProps) {
  const Icon = GAP_ICONS[kind];

  return (
    <li className="trip-stop-gap">
      <div className="trip-stop-rail" aria-hidden="true" />
      <div className="trip-stop-gap-body">
        <p className="trip-stop-gap-line">
          <Icon className="trip-stop-gap-icon" aria-hidden="true" />
          <span className="trip-stop-gap-lead">{lead}</span>
          {badge ? <span className="trip-badge">{badge}</span> : null}
          {text ? <span className="trip-stop-gap-text">{text}</span> : null}
          {fare ? <span className="trip-stop-gap-fare">{fare}</span> : null}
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
