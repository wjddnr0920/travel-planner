import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

const HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, index) => String(index * 5).padStart(2, "0"));
// 가운데 값과 위아래로 두 칸씩 보여 준다
const VISIBLE_OFFSETS = [-2, -1, 0, 1, 2];
// 트랙패드처럼 잘게 오는 휠은 이만큼(px) 모아서 한 칸 넘긴다
const WHEEL_STEP_PX = 40;

interface SpinnerColumnProps {
  // 열 이름(시·분)
  label: string;
  values: string[];
  index: number;
  onSelect: (index: number) => void;
}

// 스피너 한 열. 칸을 누르거나 휠·↑↓ 키로 고르고, 끝에서 처음으로 이어진다
function SpinnerColumn({ label, values, index, onSelect }: SpinnerColumnProps) {
  const columnRef = useRef<HTMLDivElement>(null);
  const wheelDeltaRef = useRef(0);
  const count = values.length;

  // React의 onWheel로는 페이지 스크롤을 막을 수 없어서 직접 붙인다
  useEffect(() => {
    const column = columnRef.current!;
    function handleWheel(event: WheelEvent) {
      event.preventDefault();
      if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL) {
        wheelDeltaRef.current += event.deltaY;
        if (Math.abs(wheelDeltaRef.current) < WHEEL_STEP_PX) {
          return;
        }
      } else {
        // 줄 단위로 오는 휠은 한 번에 한 칸
        wheelDeltaRef.current = event.deltaY;
      }
      const direction = Math.sign(wheelDeltaRef.current);
      wheelDeltaRef.current = 0;
      onSelect((index + direction + count) % count);
    }
    column.addEventListener("wheel", handleWheel, { passive: false });
    return () => column.removeEventListener("wheel", handleWheel);
  }, [index, count, onSelect]);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") {
      return;
    }
    event.preventDefault();
    onSelect((index + (event.key === "ArrowDown" ? 1 : -1) + count) % count);
  }

  return (
    <div ref={columnRef} className="time-spinner-column" role="group" aria-label={label} onKeyDown={handleKeyDown}>
      {VISIBLE_OFFSETS.map((offset) => {
        const slotIndex = (index + offset + count) % count;
        const tone = offset === 0 ? "is-current" : Math.abs(offset) === 1 ? "is-near" : "";
        return (
          <button
            key={offset}
            type="button"
            className={`time-spinner-slot ${tone}`.trim()}
            tabIndex={offset === 0 ? 0 : -1}
            aria-label={`${values[slotIndex]}${label}`}
            onClick={() => onSelect(slotIndex)}
          >
            {values[slotIndex]}
          </button>
        );
      })}
    </div>
  );
}

interface TimeSpinnerFieldProps {
  // 칸 앞의 그림. 작은 칸에는 없다
  icon?: ReactNode;
  // 칸 이름(입국·출국·시작·끝)
  label: string;
  // HH:MM. 아직 고르지 않았으면 빈 문자열
  value: string;
  // 비어 있을 때 창에 먼저 보여 줄 시각
  startValue?: string;
  // 시각만 보이는 작은 칸(AI 창의 시각 줄). 칸 이름은 화면 읽기 프로그램에만 알리고, 창은 칸 오른쪽에 맞춰 연다
  compact?: boolean;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onChange: (value: string) => void;
}

// 시각 칸. 누르면 칸 바로 아래에 같은 폭의 시·분 스피너 창이 겹쳐 뜨고,
// 완료를 누르거나 창 바깥을 누르거나 Esc를 누르면 닫힌다
export default function TimeSpinnerField({
  icon,
  label,
  value,
  startValue = "12:00",
  compact = false,
  open,
  onToggle,
  onClose,
  onChange
}: TimeSpinnerFieldProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const shown = value || startValue;
  const hour = shown.slice(0, 2);
  const minute = shown.slice(3, 5);

  useEffect(() => {
    if (!open) {
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      if (!rootRef.current!.contains(event.target as Node)) {
        onClose();
      }
    }
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, onClose]);

  // 비어 있던 칸에서 돌리지 않고 완료를 누르면 창에 보이던 시각을 넣는다
  function finish() {
    if (!value) {
      onChange(shown);
    }
    onClose();
  }

  return (
    <div ref={rootRef} className={`time-spinner-field ${compact ? "is-compact" : ""}`.trim()}>
      {compact ? (
        <button
          type="button"
          className={`time-spinner-compact ${open ? "is-open" : ""} ${value ? "" : "is-empty"}`.trim()}
          aria-label={`${label} ${value || "시각 고르기"}`}
          aria-expanded={open}
          onClick={onToggle}
        >
          {value || "시각 고르기"}
          <ChevronDown aria-hidden="true" />
        </button>
      ) : (
        <button
          type="button"
          className={`time-spinner-button ${open ? "is-open" : ""}`.trim()}
          aria-expanded={open}
          onClick={onToggle}
        >
          <span className="time-spinner-button-icon" aria-hidden="true">
            {icon}
          </span>
          <span>
            <span className="time-spinner-button-label">{label}</span>
            <span className={`time-spinner-button-value ${value ? "" : "is-empty"}`.trim()}>{value || "시각 고르기"}</span>
          </span>
          <ChevronDown className="time-spinner-button-chevron" aria-hidden="true" />
        </button>
      )}
      {open ? (
        <div className="time-spinner-panel">
          <div className="time-spinner">
            <SpinnerColumn
              label="시"
              values={HOURS}
              index={HOURS.indexOf(hour)}
              onSelect={(index) => onChange(`${HOURS[index]}:${minute}`)}
            />
            <span className="time-spinner-colon" aria-hidden="true">
              :
            </span>
            <SpinnerColumn
              label="분"
              values={MINUTES}
              index={MINUTES.indexOf(minute)}
              onSelect={(index) => onChange(`${hour}:${MINUTES[index]}`)}
            />
          </div>
          <button type="button" className="trip-primary-button time-spinner-done" onClick={finish}>
            완료
          </button>
        </div>
      ) : null}
    </div>
  );
}
