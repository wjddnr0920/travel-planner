import { useState, type ReactNode } from "react";
import { Moon, PlaneLanding, PlaneTakeoff, Sun } from "lucide-react";

import { DEFAULT_DAILY_END, DEFAULT_DAILY_START } from "../../lib/tripPeriod";
import type { TripTimes } from "../../types";
import TimeSpinnerField from "../TimeSpinnerField";

// 고르는 중인 시각. 입출국 시각은 고르기 전에는 비어 있다
export function timesDraft(times: TripTimes | null): TripTimes {
  return times ?? { entry_time: "", departure_time: "", daily_start_time: DEFAULT_DAILY_START, daily_end_time: DEFAULT_DAILY_END };
}

// 입출국 시각까지 다 골랐는지
export function isCompleteTimes(times: TripTimes): boolean {
  return times.entry_time !== "" && times.departure_time !== "";
}

interface TripTimeFieldsProps {
  value: TripTimes;
  // 줄 가운데의 설명(입국일·공항, 출국일·공항)
  entryDetail: string;
  departureDetail: string;
  onChange: (times: TripTimes) => void;
  // 시각 창을 열거나 닫을 때(Esc를 시각 창이 먼저 받게 하는 데 쓴다)
  onOpenChange?: (open: boolean) => void;
}

// 입국·출국·하루 시작·하루 끝 시각 네 줄. AI 창, 시간표 창, 여행 정보의 시각 바꾸기가 함께 쓴다
export default function TripTimeFields({ value, entryDetail, departureDetail, onChange, onOpenChange }: TripTimeFieldsProps) {
  const [openField, setOpenField] = useState<keyof TripTimes | null>(null);

  function open(field: keyof TripTimes | null) {
    setOpenField(field);
    onOpenChange?.(field !== null);
  }

  const rows: Array<{ field: keyof TripTimes; tone: string; icon: ReactNode; label: string; detail: string; startValue: string }> = [
    { field: "entry_time", tone: "entry", icon: <PlaneLanding />, label: "입국", detail: entryDetail, startValue: "10:00" },
    { field: "departure_time", tone: "departure", icon: <PlaneTakeoff />, label: "출국", detail: departureDetail, startValue: "18:00" },
    { field: "daily_start_time", tone: "start", icon: <Sun />, label: "하루 시작", detail: "입국 다음 날부터", startValue: DEFAULT_DAILY_START },
    { field: "daily_end_time", tone: "end", icon: <Moon />, label: "하루 끝", detail: "출국 전날까지", startValue: DEFAULT_DAILY_END }
  ];

  return (
    <ul className="manual-ai-times">
      {rows.map(({ field, tone, icon, label, detail, startValue }) => (
        <li key={field} className="manual-ai-time">
          <span className={`manual-ai-time-icon is-${tone}`} aria-hidden="true">
            {icon}
          </span>
          <span className="manual-ai-time-label">{label}</span>
          <span className="manual-ai-time-detail">{detail}</span>
          <TimeSpinnerField
            compact
            label={label}
            value={value[field]}
            startValue={startValue}
            open={openField === field}
            onToggle={() => open(openField === field ? null : field)}
            onClose={() => open(null)}
            onChange={(time) => onChange({ ...value, [field]: time })}
          />
        </li>
      ))}
    </ul>
  );
}
