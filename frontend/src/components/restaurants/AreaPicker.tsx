import { useEffect, useId, useMemo, useRef, useState, type FocusEvent } from "react";
import { ChevronDown } from "lucide-react";

import type { RegionId } from "../../lib/prefectures";
import { AREA_REGIONS, NATION_AREA, type RestaurantArea } from "../../lib/restaurantAreas";
import type { RegionRestaurant } from "../../types";

// 전체에서 처음에 보여 주는 도도부현 수. 나머지는 펼쳐서 본다
const TOP_COUNT = 10;

interface AreaPickerProps {
  // 전국 식당. 지역마다 곳 수를 센다
  restaurants: RegionRestaurant[];
  // 지금 보고 있는 지역
  area: RestaurantArea;
  // 고른 지역의 주소 이름
  onPick: (slug: string) => void;
}

// 지역 고르기(식당 둘러보기 지도 화면): 지금 보는 지역이 적힌 버튼을 누르면 그 아래로 팝업이 열린다.
// 왼쪽에서 지방을 고르면 오른쪽에 그 지방의 도도부현이 식당 많은 순으로 나온다
export default function AreaPicker({ restaurants, area, onPick }: AreaPickerProps) {
  const popupId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // 왼쪽에서 고른 지방(전체면 null)과, 전체에서 나머지 도도부현까지 펼쳤는지. 팝업을 다시 열어도 그대로다
  const [regionId, setRegionId] = useState<RegionId | null>(null);
  const [expanded, setExpanded] = useState(false);

  // 도도부현마다 곳 수를 세어 많은 순으로 놓는다
  const ranked = useMemo(
    () =>
      AREA_REGIONS.flatMap((region) =>
        region.prefectures.map((prefectureArea) => ({
          area: prefectureArea,
          regionId: region.id,
          count: restaurants.filter((restaurant) => restaurant.prefecture === prefectureArea.prefecture).length
        }))
      ).sort((a, b) => b.count - a.count),
    [restaurants]
  );

  // 열려 있는 동안 Esc를 누르면 닫는다
  useEffect(() => {
    if (!open) {
      return;
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  function close() {
    setOpen(false);
    buttonRef.current!.focus({ preventScroll: true });
  }

  // Tab으로 팝업 밖의 다른 곳으로 옮겨 가면 닫는다(다른 창으로 옮겨 초점만 사라질 때는 그대로 둔다)
  function closeOnLeave(event: FocusEvent<HTMLElement>) {
    if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget)) {
      setOpen(false);
    }
  }

  function pick(slug: string) {
    close();
    onPick(slug);
  }

  const region = AREA_REGIONS.find((item) => item.id === regionId);
  const inRegion = region ? ranked.filter((row) => row.regionId === region.id) : ranked;
  const shown = region || expanded ? inRegion : inRegion.slice(0, TOP_COUNT);
  // 맨 윗줄: 전국, 또는 고른 지방 전체
  const whole = region ? region.whole : NATION_AREA;
  const total = inRegion.reduce((sum, row) => sum + row.count, 0);

  return (
    <div className="restaurants-area" onBlur={closeOnLeave}>
      <h1>
        <button
          ref={buttonRef}
          type="button"
          className="restaurants-area-button"
          aria-label={`${area.label}. 지역 바꾸기`}
          aria-expanded={open}
          aria-controls={popupId}
          onClick={() => setOpen(!open)}
        >
          {area.label}
          <ChevronDown aria-hidden="true" />
        </button>
      </h1>
      {open ? (
        <>
          {/* 팝업 밖을 누르면 뒤의 식당이나 지도는 눌리지 않고 팝업만 닫힌다. 지역 버튼도 이 막이 덮어 다시 누르면 닫힌다 */}
          <div className="restaurants-area-backdrop" onClick={close} />
          <div id={popupId} className="restaurants-area-popup" role="group" aria-label="지역 고르기">
            <div className="restaurants-area-regions" role="group" aria-label="지방">
              <button type="button" aria-pressed={!region} onClick={() => setRegionId(null)}>
                전체
              </button>
              {AREA_REGIONS.map((item) => (
                <button key={item.id} type="button" aria-pressed={item === region} onClick={() => setRegionId(item.id)}>
                  {item.label}
                  <span>{item.city}</span>
                </button>
              ))}
            </div>
            {/* 지방을 바꾸면 목록을 새로 만들어 맨 위부터 보여 준다 */}
            <div key={regionId} className="restaurants-area-list">
              {whole ? (
                <button
                  type="button"
                  className="restaurants-area-row"
                  aria-current={whole.slug === area.slug}
                  onClick={() => pick(whole.slug)}
                >
                  <strong>{region ? `${whole.label} 전체` : whole.label}</strong>
                  <span className="restaurants-area-count">{total.toLocaleString("ko-KR")}곳</span>
                </button>
              ) : null}
              <ol>
                {shown.map((row, index) => (
                  <li key={row.area.slug}>
                    <button
                      type="button"
                      className="restaurants-area-row"
                      aria-current={row.area.slug === area.slug}
                      onClick={() => pick(row.area.slug)}
                    >
                      <span className="restaurants-area-rank" data-rank={index + 1}>
                        {index + 1}
                      </span>
                      <strong>
                        {row.area.label}
                        {row.area.city ? <em>({row.area.city})</em> : null}
                      </strong>
                      <span className="restaurants-area-count">{row.count.toLocaleString("ko-KR")}곳</span>
                    </button>
                  </li>
                ))}
              </ol>
              {region ? null : (
                <button
                  type="button"
                  className="restaurants-area-more"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? "접기" : `나머지 ${ranked.length - TOP_COUNT}개 지역 보기`}
                  <ChevronDown aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
