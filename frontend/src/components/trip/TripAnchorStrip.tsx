import type { ReactNode } from "react";

import type { TripPlacesDocument } from "../../types";
import { ANCHOR_META, type AnchorKind } from "./TripStops";

type AnchorField = "hotel" | "arrival_airport" | "departure_airport";

const STRIP_ROWS: Array<{ kind: AnchorKind; field: AnchorField }> = [
  { kind: "hotel", field: "hotel" },
  { kind: "arrival", field: "arrival_airport" },
  { kind: "departure", field: "departure_airport" }
];

interface TripAnchorRowProps {
  // 아이콘 칸의 색(숙소·공항 종류, 여행 날짜)
  tone: AnchorKind | "dates";
  icon: ReactNode;
  label: string;
  // 아직 정하지 않았으면 null
  value: string | null;
  // 줄 끝의 버튼(변경·고르기)
  action?: ReactNode;
}

// 띠의 한 줄: 아이콘, 이름표, 값, 버튼
export function TripAnchorRow({ tone, icon, label, value, action }: TripAnchorRowProps) {
  return (
    <li className="trip-anchor-row">
      <span className={`trip-anchor-icon trip-anchor-icon--${tone}`} aria-hidden="true">
        {icon}
      </span>
      <span className="trip-anchor-label">{label}</span>
      <span className={`trip-anchor-value ${value === null ? "is-unset" : ""}`.trim()}>{value ?? "미정"}</span>
      {action}
    </li>
  );
}

interface TripAnchorStripProps {
  // 띠를 가리키는 이름(화면에는 보이지 않는다)
  label: string;
  // 장소 문서의 숙소·공항. 직접 일정에서 아직 고르지 않은 곳은 null
  places: Pick<TripPlacesDocument, AnchorField>;
  // 고칠 수 있으면 종류별로 고르는 창을 연다. 없으면 보기만 한다
  onPick?: (kind: AnchorKind) => void;
  disabled?: boolean;
  // 숙소·공항 위에 더하는 줄(직접 일정의 여행 날짜)
  children?: ReactNode;
}

// 숙소와 입출국 공항. 장소·동선·시간표가 같은 자리에 보여 주고, 고치는 것은 장소 페이지에서만 한다
export default function TripAnchorStrip({ label, places, onPick, disabled = false, children }: TripAnchorStripProps) {
  return (
    <section aria-label={label}>
      <ul className="trip-anchor-list">
        {children}
        {STRIP_ROWS.map(({ kind, field }) => {
          const place = places[field];
          const { label: kindLabel, icon } = ANCHOR_META[kind];
          const actionLabel = place ? "변경" : "고르기";
          return (
            <TripAnchorRow
              key={kind}
              tone={kind}
              icon={<img src={icon} alt="" />}
              label={kindLabel}
              value={place?.place_name ?? null}
              action={
                onPick ? (
                  <button
                    type="button"
                    className="trip-anchor-button"
                    disabled={disabled}
                    aria-label={`${kindLabel} ${actionLabel}`}
                    onClick={() => onPick(kind)}
                  >
                    {actionLabel}
                  </button>
                ) : undefined
              }
            />
          );
        })}
      </ul>
    </section>
  );
}
