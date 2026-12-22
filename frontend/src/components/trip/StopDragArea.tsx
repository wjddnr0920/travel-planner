import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter
} from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { attractionNumbers, isMeal, openMealType, stopName } from "../../lib/itinerary";
import type { DayInfo } from "../../lib/tripPeriod";
import type { ItineraryStop, MealType, TripItinerary } from "../../types";
import type { StopDragProps } from "./TripStops";

// 끄는 중인 칸
interface Dragging {
  stop: ItineraryStop;
  // 일차별 칸의 ID 순서. 다른 날로 넘어가면 바로 바꾸고, 같은 날 안에서는 놓을 때 바꾼다
  order: string[][];
  // 식사이면 지금 놓인 날에서의 끼니(다른 날로 가면 그날 빈 끼니)
  mealType: MealType | null;
  // 자리를 바꿀 칸. 자기 자리거나 일정에 칸이 없으면 자기 ID나 일차 ID다
  overId: string;
  // 키보드로 옮기는지. 화살표를 누를 때마다 순서를 바로 바꿔 보여 주고, 따라다니는 카드는 띄우지 않는다
  byKeyboard: boolean;
}

// 움직이기 시작한 것으로 보는 거리(px). 그보다 적게 움직이면 누른 것으로 본다(카드 펼치기, 사진 크게 보기)
const DRAG_START_PX = 6;
const TOUCH_HOLD_MS = 200;
const TOUCH_TOLERANCE_PX = 8;
// 화면 끝에서 저절로 내려가는 빠르기. 기본값(10)은 하루가 1초도 안 되어 지나가 고르기 어렵다
const AUTO_SCROLL_ACCELERATION = 4;

// 키보드로 옮기는 중인지
const KeyboardDragContext = createContext(false);

function dayKey(day: number): string {
  return `day:${day}`;
}

// 칸이나 일차의 ID가 들어 있는 날(0부터)
function dayIndexOf(order: string[][], id: string): number {
  return id.startsWith("day:") ? Number(id.slice(4)) - 1 : order.findIndex((ids) => ids.includes(id));
}

// 끄는 칸을 자리를 바꿀 칸까지 옮긴 순서(놓으면 이렇게 된다)
function previewOrder({ stop, order, overId }: Dragging): string[][] {
  return order.map((ids) =>
    ids.includes(stop.id) && ids.includes(overId) ? arrayMove(ids, ids.indexOf(stop.id), ids.indexOf(overId)) : ids
  );
}

interface DragView {
  // 지금 그릴 일차별 칸의 ID 순서
  order: string[][];
  // 관광지 순서 번호. 끄는 동안에는 놓으면 될 번호를 바로 보여 준다
  numbers: Map<string, number>;
}

interface StopDragAreaProps {
  itinerary: TripItinerary;
  infos: DayInfo[];
  // 끌기 시작했을 때
  onDragStart: () => void;
  // 놓은 뒤의 일차별 순서. 식사를 다른 끼니로 옮겼으면 그 끼니도 함께 준다
  onDrop: (order: string[][], movedMeal: { id: string; mealType: MealType } | null) => void;
  // 놓을 수 없는 날에 놓았을 때(이동만 하는 날, 끼니가 다 찬 날)
  onBlocked: (stop: ItineraryStop, day: number) => void;
  // 끄는 동안 마우스를 따라다니는 카드. 식사이면 놓았을 때의 끼니도 함께 준다
  renderOverlay: (stop: ItineraryStop, mealType: MealType | null) => ReactNode;
  children: (view: DragView) => ReactNode;
}

// 일정의 카드를 끌어서 순서를 바꾸거나 다른 날로 옮기는 자리. 일차들을 감싼다.
// 점심은 저녁보다 앞에만 놓이고, 식사는 그 끼니가 빈 날로만 옮긴다. 숙소·공항은 움직이지 않는다
export default function StopDragArea({
  itinerary,
  infos,
  onDragStart,
  onDrop,
  onBlocked,
  renderOverlay,
  children
}: StopDragAreaProps) {
  const savedOrder = useMemo(() => itinerary.days.map((day) => day.stops.map((stop) => stop.id)), [itinerary]);
  const stopsById = useMemo(
    () => new Map(itinerary.days.flatMap((day) => day.stops.map((stop) => [stop.id, stop] as const))),
    [itinerary]
  );
  const [dragging, setDragging] = useState<Dragging | null>(null);
  // 놓을 자리를 찾는 함수는 화면을 다시 그리기 전에도 불려 지금 값을 따로 둔다
  const draggingRef = useRef<Dragging | null>(null);
  // 끄는 카드가 놓을 수 없는 날 위에 있으면 그날
  const blockedDayRef = useRef<number | null>(null);

  function updateDragging(next: Dragging | null) {
    draggingRef.current = next;
    setDragging(next);
  }

  // 끄는 칸이 그날 들어갈 수 있으면 식사의 끼니(들를 곳은 null)를, 들어갈 수 없으면 false를 돌려준다
  function mealTypeOn(stop: ItineraryStop, dayIndex: number): MealType | null | false {
    if (infos[dayIndex].moveOnly) {
      return false;
    }
    if (!isMeal(stop)) {
      return null;
    }
    const day = itinerary.days[dayIndex];
    if (day.stops.includes(stop)) {
      return stop.meal_type;
    }
    return openMealType(day.stops, infos[dayIndex].meals, stop.meal_type) ?? false;
  }

  // 이 순서에서 점심이 저녁보다 앞인지. 끄는 식사는 지금 놓인 날에서의 끼니로 본다
  function lunchFirst(ids: string[], current: Dragging): boolean {
    const meals = ids.flatMap((id) => {
      const stop = stopsById.get(id)!;
      return isMeal(stop) ? [id === current.stop.id ? current.mealType : stop.meal_type] : [];
    });
    return meals.length < 2 || meals[0] === "lunch";
  }

  // 다른 날의 wanted번째 자리에 끼운다. 점심이 저녁보다 앞이 되는 가장 가까운 자리로 한다
  function movedToDay(current: Dragging, dayIndex: number, wanted: number): Dragging {
    const { stop, order } = current;
    const rest = order[dayIndex];
    const places = Array.from({ length: rest.length + 1 }, (_, index) => [
      ...rest.slice(0, index),
      stop.id,
      ...rest.slice(index)
    ]);
    const ids = places
      .filter((place) => lunchFirst(place, current))
      .reduce((nearest, place) =>
        Math.abs(place.indexOf(stop.id) - wanted) < Math.abs(nearest.indexOf(stop.id) - wanted) ? place : nearest
      );
    return {
      ...current,
      overId: stop.id,
      order: order.map((item, index) => (index === dayIndex ? ids : item.filter((id) => id !== stop.id)))
    };
  }

  // 놓을 자리: 끄는 카드의 가운데에서 가장 가까운 날을 먼저 정하고, 그날 칸 중 가운데가 가장 가까운 칸과 자리를 바꾼다
  const findPlace: CollisionDetection = ({ collisionRect, droppableRects }) => {
    const current = draggingRef.current;
    if (!current) {
      return [];
    }
    if (current.byKeyboard) {
      return [{ id: current.stop.id }];
    }
    const center = collisionRect.top + collisionRect.height / 2;
    const distances = infos.map(({ day }) => {
      const rect = droppableRects.get(dayKey(day));
      return rect ? Math.max(rect.top - center, center - rect.bottom, 0) : Infinity;
    });
    const dayIndex = distances.indexOf(Math.min(...distances));
    if (mealTypeOn(current.stop, dayIndex) === false) {
      blockedDayRef.current = dayIndex + 1;
      return [];
    }
    blockedDayRef.current = null;
    const ids = current.order[dayIndex];
    const activeIndex = ids.indexOf(current.stop.id);
    const candidates = ids
      .filter((id, index) => activeIndex < 0 || lunchFirst(arrayMove(ids, activeIndex, index), current))
      .flatMap((id) => {
        const rect = droppableRects.get(id);
        return rect ? [{ id, distance: Math.abs(rect.top + rect.height / 2 - center) }] : [];
      })
      .sort((left, right) => left.distance - right.distance);
    return [{ id: candidates[0]?.id ?? dayKey(dayIndex + 1) }];
  };

  // 키보드: 위아래 화살표를 누를 때마다 한 칸씩, 그날에서 더 갈 곳이 없으면 놓을 수 있는 다음 날로 옮긴다
  const moveByArrow: KeyboardCoordinateGetter = (event) => {
    const current = draggingRef.current;
    const step = event.code === "ArrowDown" ? 1 : event.code === "ArrowUp" ? -1 : 0;
    if (step === 0 || !current) {
      return undefined;
    }
    event.preventDefault();
    const { stop, order } = current;
    const dayIndex = dayIndexOf(order, stop.id);
    const ids = order[dayIndex];
    const position = ids.indexOf(stop.id);
    const moved = arrayMove(ids, position, position + step);
    if (position + step >= 0 && position + step < ids.length && lunchFirst(moved, current)) {
      updateDragging({ ...current, order: order.map((item, index) => (index === dayIndex ? moved : item)) });
      return undefined;
    }
    for (let index = dayIndex + step; index >= 0 && index < infos.length; index += step) {
      const mealType = mealTypeOn(stop, index);
      if (mealType !== false) {
        updateDragging(movedToDay({ ...current, mealType }, index, step === 1 ? 0 : order[index].length));
        break;
      }
    }
    return undefined;
  };

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: DRAG_START_PX } }),
    useSensor(TouchSensor, { activationConstraint: { delay: TOUCH_HOLD_MS, tolerance: TOUCH_TOLERANCE_PX } }),
    useSensor(KeyboardSensor, { coordinateGetter: moveByArrow })
  );

  function handleDragStart({ active, activatorEvent }: DragStartEvent) {
    const stop = stopsById.get(String(active.id))!;
    updateDragging({
      stop,
      order: savedOrder,
      mealType: isMeal(stop) ? stop.meal_type : null,
      overId: stop.id,
      byKeyboard: activatorEvent instanceof KeyboardEvent
    });
    onDragStart();
  }

  function handleDragOver({ active, over }: DragOverEvent) {
    const current = draggingRef.current;
    if (!current || current.byKeyboard) {
      return;
    }
    const { stop } = current;
    // 놓을 수 없는 날 위에서는 원래 자리에 둔다
    if (!over) {
      updateDragging({ ...current, order: savedOrder, mealType: isMeal(stop) ? stop.meal_type : null, overId: stop.id });
      return;
    }
    const overId = String(over.id);
    const toIndex = dayIndexOf(current.order, overId);
    if (current.order[toIndex].includes(stop.id)) {
      updateDragging({ ...current, overId });
      return;
    }
    // 다른 날로 넘어갔다. 겹친 칸의 앞이나 뒤에 끼운다
    const rest = current.order[toIndex];
    const translated = active.rect.current.translated!;
    const below = translated.top + translated.height / 2 > over.rect.top + over.rect.height / 2;
    const wanted = rest.includes(overId) ? rest.indexOf(overId) + (below ? 1 : 0) : rest.length;
    updateDragging(movedToDay({ ...current, mealType: mealTypeOn(stop, toIndex) || null }, toIndex, wanted));
  }

  function handleDragEnd({ over }: DragEndEvent) {
    const current = draggingRef.current!;
    updateDragging(null);
    if (!over) {
      if (blockedDayRef.current !== null) {
        onBlocked(current.stop, blockedDayRef.current);
      }
      return;
    }
    const order = previewOrder({ ...current, overId: String(over.id) });
    if (JSON.stringify(order) === JSON.stringify(savedOrder)) {
      return;
    }
    const { stop, mealType } = current;
    onDrop(order, isMeal(stop) && mealType !== stop.meal_type ? { id: stop.id, mealType: mealType! } : null);
  }

  const order = dragging?.order ?? savedOrder;
  const numbers = useMemo(() => {
    const shown = dragging ? previewOrder(dragging) : savedOrder;
    return new Map(shown.flatMap((ids) => [...attractionNumbers(ids.map((id) => stopsById.get(id)!))]));
  }, [dragging, savedOrder, stopsById]);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={findPlace}
      autoScroll={{ acceleration: AUTO_SCROLL_ACCELERATION }}
      // 다른 날로 넘어가면 두 날의 높이가 바뀌어 끄는 동안 계속 잰다
      measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      accessibility={{
        screenReaderInstructions: {
          draggable: "스페이스로 잡고 위아래 화살표로 옮긴 뒤 스페이스로 놓아요. Esc를 누르면 그만둬요."
        },
        announcements: {
          onDragStart: ({ active }) => `${stopName(stopsById.get(String(active.id))!)}을 잡았어요.`,
          onDragOver: () => undefined,
          onDragEnd: ({ active }) => `${stopName(stopsById.get(String(active.id))!)}을 놓았어요.`,
          onDragCancel: () => "옮기기를 그만뒀어요."
        }
      }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={() => updateDragging(null)}
    >
      <KeyboardDragContext.Provider value={dragging?.byKeyboard ?? false}>
        {children({ order, numbers })}
      </KeyboardDragContext.Provider>
      {/* 사이드바 안에 두면 사이드바의 흐림 효과가 fixed의 기준이 되어 어긋나서 body에 그린다 */}
      {createPortal(
        <DragOverlay className="trip-stop-flying" zIndex={50}>
          {dragging && !dragging.byKeyboard ? <ol className="trip-stop-list">{renderOverlay(dragging.stop, dragging.mealType)}</ol> : null}
        </DragOverlay>,
        document.body
      )}
    </DndContext>
  );
}

interface SortableDayProps {
  day: number;
  ids: string[];
  children: ReactNode;
}

// 하루의 순서 목록. 출발지·도착지 카드까지 이 안에 두어, 그 위에 놓아도 그날에 들어간다
export function SortableDay({ day, ids, children }: SortableDayProps) {
  const { setNodeRef } = useDroppable({ id: dayKey(day) });
  return (
    <SortableContext items={ids} strategy={verticalListSortingStrategy}>
      <ol ref={setNodeRef} className="trip-stop-list">
        {children}
      </ol>
    </SortableContext>
  );
}

interface SortableStopProps {
  id: string;
  // 손잡이를 읽어 주는 이름
  name: string;
  disabled: boolean;
  children: (drag: StopDragProps) => ReactNode;
}

// 끌어서 옮기는 칸 하나
export function SortableStop({ id, name, disabled, children }: SortableStopProps) {
  const sortable = useSortable({ id, disabled, attributes: { roleDescription: "끌어서 옮기기" } });
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = sortable;
  const byKeyboard = useContext(KeyboardDragContext);
  const { node, index } = sortable;

  // 키보드로 옮긴 카드가 보이게 따라 내려간다
  useEffect(() => {
    if (byKeyboard && isDragging) {
      node.current!.scrollIntoView({ block: "center" });
    }
  }, [byKeyboard, isDragging, node, index]);

  // 카드 머리에는 키보드 잡기를 붙이지 않는다(머리의 단추가 스페이스·엔터로 펼쳐진다)
  const { onKeyDown: _keyboard, ...pointerListeners } = listeners ?? {};
  return children({
    ref: setNodeRef,
    style: { transform: CSS.Translate.toString(transform), transition },
    dragging: isDragging ? (byKeyboard ? "keyboard" : "pointer") : null,
    gripRef: setActivatorNodeRef,
    gripProps: { ...attributes, ...listeners, "aria-label": `${name} 옮기기` },
    headProps: pointerListeners
  });
}
