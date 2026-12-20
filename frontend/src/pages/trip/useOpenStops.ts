import { useState } from "react";

// 지도에 표시한 장소. 일차와 함께 두어, 다른 날을 고르면 그날 지도에는 표시하지 않는다
interface HighlightedPlace {
  day: number;
  placeId: string;
}

// 펼쳐 둔 블록과 지도에 표시한 장소. 블록을 펼쳐도 이미 펼친 블록은 그대로 두고, 지도 표시는 하나만 둔다.
// 카드를 펼치면(펼칠 내용이 없는 카드는 누르면) 지도는 그대로 두고 그 장소 핀을 표시한다. 다른 날의 카드면 지도를 그날로 바꾼다.
// 그 카드를 접거나 다시 누르면 표시를 없애고, 다른 카드를 누르면 그 카드로 옮긴다.
// 전체 일정 보기(allDays)에서 카드를 누르면 그날 보기로 바꾸고 그 장소를 표시한다
export function useOpenStops(selectedDay: number, onSelectDay: (day: number) => void, allDays: boolean) {
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(new Set());
  const [highlighted, setHighlighted] = useState<HighlightedPlace | null>(null);

  const isHighlighted = (day: number, placeId: string) => highlighted?.day === day && highlighted.placeId === placeId;

  function highlight(day: number, placeId: string) {
    if (allDays || day !== selectedDay) {
      onSelectDay(day);
    }
    setHighlighted({ day, placeId });
  }

  // 누르면 그 장소를 표시하고, 표시한 장소를 다시 누르면 없앤다
  function select(day: number, placeId: string | null) {
    return {
      selected: placeId !== null && isHighlighted(day, placeId),
      onSelect:
        placeId === null
          ? undefined
          : () => (!allDays && isHighlighted(day, placeId) ? setHighlighted(null) : highlight(day, placeId))
    };
  }

  return {
    // 지도에 표시할 장소. 하루 보기에서 고른 날의 장소만 표시한다
    highlightedPlaceId: !allDays && highlighted?.day === selectedDay ? highlighted.placeId : null,
    // 관광지·먹고 마시는 곳 카드에 넘길 펼침과 지도 표시. 펼칠 내용이 없는 카드는 누르면 표시만 한다.
    // placeId가 없으면(식당을 정하지 않은 식사) 지도에 표시하지 않는다
    card(key: string, day: number, placeId: string | null) {
      const open = openKeys.has(key);
      return {
        open,
        onToggle() {
          setOpenKeys((current) => {
            const next = new Set(current);
            if (!next.delete(key)) {
              next.add(key);
            }
            return next;
          });
          if (placeId === null) {
            return;
          }
          if (!open) {
            highlight(day, placeId);
          } else if (isHighlighted(day, placeId)) {
            setHighlighted(null);
          }
        },
        ...select(day, placeId)
      };
    },
    // 숙소·공항 카드에 넘길 지도 표시. 직접 일정에서 아직 정하지 않았으면 placeId가 없다
    anchor: select
  };
}

export type OpenStops = ReturnType<typeof useOpenStops>;
