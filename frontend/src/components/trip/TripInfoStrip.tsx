import { BedDouble, CalendarDays, ChevronDown, ChevronUp, Clock3, Plane } from "lucide-react";
import type { ReactNode } from "react";

import { countTripDays, formatTripDate, formatTripLength } from "../../lib/tripFormat";
import type { TripPeriodEdits } from "../../lib/tripPeriod";
import type { SelectedPlace, TripItinerary } from "../../types";
import { ANCHOR_META, type AnchorKind } from "./TripStops";

const UNSET_DATES = "여행 날짜 미정";

// 접은 첫 줄: "12/18(금) 10:00 입국 ~ 12/20(일) 19:00 출국". 시각을 정하지 않았으면 날짜만
function periodText({ dates, times }: TripPeriodEdits): string | null {
  if (dates === null) {
    return null;
  }
  const entry = formatTripDate(dates.entry_date);
  const departure = formatTripDate(dates.departure_date);
  return times ? `${entry} ${times.entry_time} 입국 ~ ${departure} ${times.departure_time} 출국` : `${entry} ~ ${departure}`;
}

// 접은 둘째 줄의 공항. 입국·출국 공항이 같으면 한 번만, 다르면 "간사이 국제공항 → 하네다 공항"
function airportsText(arrival: SelectedPlace | null, departure: SelectedPlace | null): string | null {
  if (arrival === null && departure === null) {
    return null;
  }
  if (arrival?.place_id === departure?.place_id) {
    return arrival!.place_name;
  }
  return `${arrival?.place_name ?? "입국 공항 미정"} → ${departure?.place_name ?? "출국 공항 미정"}`;
}

interface InfoRowProps {
  tone: AnchorKind | "dates" | "times";
  icon: ReactNode;
  label: string;
  // 아직 정하지 않았으면 null
  value: string | null;
  // 고치는 칸을 펼쳐 둔 동안에는 단추가 없다
  onChange?: () => void;
  disabled: boolean;
}

// 펼친 여행 정보의 한 줄
function InfoRow({ tone, icon, label, value, onChange, disabled }: InfoRowProps) {
  const action = value === null ? "정하기" : "변경";
  return (
    <li className="trip-anchor-row">
      <span className={`trip-anchor-icon trip-anchor-icon--${tone}`} aria-hidden="true">
        {icon}
      </span>
      <span className="trip-anchor-label">{label}</span>
      <span className={`trip-anchor-value ${value === null ? "is-unset" : ""}`.trim()}>{value ?? "미정"}</span>
      {onChange ? (
        <button type="button" className="trip-anchor-button" disabled={disabled} aria-label={`${label} ${action}`} onClick={onChange}>
          {action}
        </button>
      ) : null}
    </li>
  );
}

const ANCHOR_FIELDS: Array<{ kind: AnchorKind; field: "hotel" | "arrival_airport" | "departure_airport" }> = [
  { kind: "hotel", field: "hotel" },
  { kind: "arrival", field: "arrival_airport" },
  { kind: "departure", field: "departure_airport" }
];

interface TripInfoEdit {
  open: boolean;
  onToggle: () => void;
  // 여행 날짜·시각 줄 아래에 펼쳐 둔 칸
  form: { kind: "dates" | "times"; element: ReactNode } | null;
  disabled: boolean;
  onChangeDates: () => void;
  onChangeTimes: () => void;
  onPickAnchor: (kind: AnchorKind) => void;
}

interface TripInfoStripProps {
  itinerary: TripItinerary;
  period: TripPeriodEdits;
  // 고칠 수 있을 때만 있다(시간표와 만드는 중에는 보기만 한다)
  edit?: TripInfoEdit;
}

// 여행 날짜·시각·숙소·공항. 평소에는 두 줄로 접어 두고, [바꾸기]를 누르면 그 자리에서 다섯 줄로 펼쳐 하나씩 바꾼다
export default function TripInfoStrip({ itinerary, period, edit }: TripInfoStripProps) {
  const { hotel, arrival_airport: arrival, departure_airport: departure } = itinerary;
  const { dates, times } = period;

  if (edit?.open) {
    const { form, disabled } = edit;
    return (
      <section aria-label="여행 정보" data-tour="info">
        <ul className="trip-anchor-list is-open">
          <li className="trip-facts-head">
            여행 정보
            <button type="button" className="trip-anchor-button trip-facts-toggle" aria-expanded onClick={edit.onToggle}>
              접기
              <ChevronUp aria-hidden="true" strokeWidth={2.4} />
            </button>
          </li>
          <InfoRow
            tone="dates"
            icon={<CalendarDays />}
            label="여행 날짜"
            value={
              dates &&
              `${formatTripDate(dates.entry_date)} ~ ${formatTripDate(dates.departure_date)} · ${formatTripLength(
                countTripDays(dates.entry_date, dates.departure_date)
              )}`
            }
            disabled={disabled}
            onChange={form?.kind === "dates" ? undefined : edit.onChangeDates}
          />
          {form?.kind === "dates" ? <li className="trip-anchor-form">{form.element}</li> : null}
          <InfoRow
            tone="times"
            icon={<Clock3 />}
            label="시각"
            value={times && `${times.entry_time} 입국 · ${times.departure_time} 출국`}
            disabled={disabled}
            onChange={form?.kind === "times" ? undefined : edit.onChangeTimes}
          />
          {form?.kind === "times" ? <li className="trip-anchor-form">{form.element}</li> : null}
          {ANCHOR_FIELDS.map(({ kind, field }) => (
            <InfoRow
              key={kind}
              tone={kind}
              icon={<img src={ANCHOR_META[kind].icon} alt="" />}
              label={ANCHOR_META[kind].label}
              value={itinerary[field]?.place_name ?? null}
              disabled={disabled}
              onChange={() => edit.onPickAnchor(kind)}
            />
          ))}
        </ul>
      </section>
    );
  }

  const periodLine = periodText(period);
  const airportLine = airportsText(arrival, departure);
  const allSet = dates !== null && hotel !== null && arrival !== null && departure !== null;
  return (
    <section className="trip-facts" aria-label="여행 정보" data-tour="info">
      <ul>
        <li>
          <CalendarDays aria-hidden="true" />
          <span className={periodLine ? "" : "is-unset"}>{periodLine ?? UNSET_DATES}</span>
        </li>
        <li>
          <BedDouble aria-hidden="true" />
          <span className={hotel ? "" : "is-unset"}>{hotel?.place_name ?? "숙소 미정"}</span>
          <i aria-hidden="true" />
          <Plane aria-hidden="true" />
          <span className={airportLine ? "" : "is-unset"}>{airportLine ?? "공항 미정"}</span>
        </li>
      </ul>
      {edit ? (
        <button
          type="button"
          className="trip-anchor-button trip-facts-toggle"
          disabled={edit.disabled}
          aria-expanded={false}
          aria-label={`여행 정보 ${allSet ? "바꾸기" : "정하기"}`}
          onClick={edit.onToggle}
        >
          {allSet ? "바꾸기" : "정하기"}
          <ChevronDown aria-hidden="true" strokeWidth={2.4} />
        </button>
      ) : null}
    </section>
  );
}
