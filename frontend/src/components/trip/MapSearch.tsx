import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { MapPin, Search, X } from "lucide-react";

import {
  centerVisibleMap,
  fitVisibleMap,
  getCoveredWidth,
  getVisibleBounds,
  revealPoint,
  waitForCameraIdle
} from "../googlePlanMap/geometry";
import { buildPoiInfoContent } from "../googlePlanMap/infoContent";
import { createSearchPinIcon } from "../googlePlanMap/markerIcons";
import type { MapItineraryDayOption } from "../googlePlanMap/types";
import {
  askNames,
  decideSearch,
  regionWords,
  SEARCH_RESULT_LIMIT,
  type NameAnswer,
  type PlaceName,
  type PlaceSearch,
  type SearchArea
} from "../../lib/mapSearch";
import { fetchPlaceById, type AutocompletePlace } from "../../lib/selectedPlace";

// 글자를 칠 때 이만큼 더 치지 않으면 구글에 한 번 물어본다(ms)
const TYPING_PAUSE_MS = 500;
// 이보다 짧은 글자로는 물어보지 않는다
const MIN_TYPED_LENGTH = 2;
// 한 곳을 보여 줄 때의 확대 수준. 그날 장소에 맞출 때도 이보다 확대하지 않는다(보이는 지도 안에서 찾으므로 너무 좁으면 결과가 적다)
const PLACE_ZOOM = 15;
// 결과 핀의 폭(px)과 겹침 순서. 고른 곳은 파랗게 채워 크게, 위로 올린다
const PIN = { size: 27, zIndex: 8, picked: false };
const PICKED_PIN = { size: 37, zIndex: 40, picked: true };
// 핀 위에 뜨는 장소 카드가 다 보이게 핀 둘레에 남길 자리(px)
const CARD_ROOM = { side: 196, top: 330, bottom: 40 };
// 카드를 핀 머리 위로 올리는 높이(px)
const CARD_LIFT = 48;
// 일차 메뉴의 줄 높이와 위아래 여백, 누른 자리에서 띄우는 거리(px)
const MENU = { row: 34, padding: 14, gap: 20, shift: 50 };
const NOTICE_MS = 5000;

const SEARCH_ERROR = "장소를 검색하지 못했어요. 잠시 후 다시 시도해 주세요.";
const LOCKED = "지금은 일정을 고칠 수 없어요.";
const NO_OPEN_DAY = "장소를 담을 수 있는 날이 없어요.";

const RESULT_LIST = ".map-search-results";

// Places UI Kit의 고급 결과 목록. 설치된 @types/google.maps에 없어서 쓰는 모양만 적는다
type PlaceListElement = HTMLElement & { places: google.maps.places.Place[]; attributionPosition: string };
interface PlaceListLibrary {
  AdvancedPlaceSearchElement: new (options: { selectable: boolean }) => PlaceListElement;
  PlaceTextSearchRequestElement: new (
    options: { textQuery: string; maxResultCount: number } & SearchArea
  ) => HTMLElement;
}
type PlaceListEvent = Event & { place: google.maps.places.Place };

// 결과 목록의 가게 하나에 보여 주는 것. 담는 버튼은 우리 것이고, 누르면 gmp-click이 온다
const listItemHtml = (addLabel: string) =>
  '<gmp-place-media preferred-size="small"></gmp-place-media><gmp-place-name></gmp-place-name><gmp-place-rating></gmp-place-rating>' +
  "<gmp-place-type></gmp-place-type><gmp-place-price></gmp-place-price><gmp-place-open-now-status></gmp-place-open-now-status>" +
  `<gmp-place-button label="${addLabel}" action-aria-label="${addLabel}">` +
  '<svg slot="icon-start" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/><path d="M12 5v14"/></svg>' +
  "</gmp-place-button>";

// [+ 장소 추가]를 누른 날의 장소에 지도를 맞춘다. 열려 있던 결과 목록은 곧 닫히니 가리는 것으로 치지 않는다
export function showDayPlaces(map: google.maps.Map, points: google.maps.LatLngLiteral[]) {
  fitVisibleMap(map, points, PLACE_ZOOM, getCoveredWidth(map));
}

interface MapSearchProps {
  map: google.maps.Map;
  // 지도에서 핀이나 장소를 누르면 뜨는 카드. 검색으로 띄운 카드와 함께 두지 않는다
  mapCard: google.maps.InfoWindow;
  // 일정의 [+ 장소 추가]를 누른 날. 있으면 날을 묻지 않고 이 날에 바로 담는다. 누를 때마다 새 값이라 검색을 처음부터 다시 한다
  searchDay: { day: number } | null;
  onEndSearchDay: () => void;
  // 담을 수 있는 날. searchDay가 있으면 그날 하나다
  dayOptions: MapItineraryDayOption[];
  // 일정을 고칠 수 없는 동안(저장하거나 만드는 중)
  locked: boolean;
  // 이미 일정에 있는 장소 ID(쉼표로 이음). 일정 핀으로 보이니 결과 핀에서 뺀다
  placedIds: string;
  // 이미 여행에 있는 장소면 그 이유, 아니면 null
  placedReason: (placeId: string) => string | null;
  onAdd: (day: number, place: AutocompletePlace) => void;
}

// 일정 지도 왼쪽 위의 장소 검색. 글자를 치면 이름이 맞는 곳을, Enter를 누르면 목록과 핀을 보여 주고 바로 일정에 담는다
export default function MapSearch({
  map,
  mapCard,
  searchDay,
  onEndSearchDay,
  dayOptions,
  locked,
  placedIds,
  placedReason,
  onAdd
}: MapSearchProps) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  // 글자를 치는 중인지(이름 목록을 보여 줄지)와, 물어본 답. 더 치는 동안에는 앞의 답에 든 이름을 그대로 보여 준다
  const [typing, setTyping] = useState(false);
  const [answer, setAnswer] = useState<NameAnswer | null>(null);
  // 화살표로 고른 줄. 0은 맨 위 '모두 찾기'
  const [activeRow, setActiveRow] = useState(0);
  const [listOpen, setListOpen] = useState(false);
  const [places, setPlaces] = useState<google.maps.places.Place[]>([]);
  // 찾은 뒤 지도를 옮겼는지([이 지역 검색]을 보여 줄지)
  const [moved, setMoved] = useState(false);
  const [menu, setMenu] = useState<{ placeId: string; left: number; top: number } | null>(null);
  // 결과 핀 중 카드를 띄운 곳
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const listHostRef = useRef<HTMLDivElement>(null);
  // 마지막으로 물어본 답. 지도를 옮기지 않고 같은 글자로 돌아오면 다시 묻지 않는다
  const lastAnswer = useRef<NameAnswer | null>(null);
  // [이 지역 검색]으로 찾을 말
  const hereWords = useRef("");
  // 새로 찾거나 지우면 늘려, 그 앞에 묻던 검색의 답을 버린다. 카드도 같다
  const searchSeq = useRef(0);
  const cardSeq = useRef(0);
  // 앱이 지도를 움직이는 중인지. 그 움직임으로는 [이 지역 검색]을 띄우지 않는다
  const appMoving = useRef(false);
  // 결과 목록에서 마지막으로 누른 자리. 목록이 버튼 자리를 알려 주지 않아 여기에 일차 메뉴를 연다
  const pressedAt = useRef({ x: 0, y: 0 });
  const card = useRef<google.maps.InfoWindow | null>(null);
  // 이름으로 고른 곳의 핀(결과 목록이 없어 따로 찍는다)
  const pickedPin = useRef<google.maps.Marker | null>(null);
  // 담는 중인 장소. 두 번 연달아 눌러도 한 번만 담는다
  const adding = useRef(new Set<string>());
  // 카드와 목록은 띄운 뒤에도 남아 있으니, 누를 때의 값을 여기서 읽는다
  const latest = useRef({ dayOptions, locked, placedReason, onAdd });
  latest.current = { dayOptions, locked, placedReason, onAdd };

  const text = query.trim();
  const region = answer?.text === text ? answer.region : null;
  const names = answer?.places ?? [];
  const addLabel = searchDay ? `${searchDay.day}일차에 담기` : "일정에 담기";

  // 글자를 치다 잠깐 멈추면 보고 있는 지도를 기준으로 이름이 맞는 곳을 물어본다
  useEffect(() => {
    if (!typing || text.length < MIN_TYPED_LENGTH) {
      setAnswer(null);
      return;
    }
    if (lastAnswer.current?.text === text) {
      setAnswer(lastAnswer.current);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const next = await askNames(text, getVisibleBounds(map, getCoveredWidth(map, RESULT_LIST)));
      if (!cancelled) {
        lastAnswer.current = next;
        setAnswer(next);
      }
    }, TYPING_PAUSE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [map, text, typing]);

  // 지도를 옮기면 같은 글자라도 다시 물어본다(가까운 곳이 달라진다)
  useEffect(() => {
    const listener = map.addListener("center_changed", () => {
      lastAnswer.current = null;
    });
    return () => listener.remove();
  }, [map]);

  // [+ 장소 추가]를 누르면 바로 칠 수 있게 한다. 담을 날이 바뀌면 하던 검색은 지운다(목록의 버튼 이름이 그날로 되어 있다)
  useEffect(() => {
    if (searchDay) {
      inputRef.current!.focus({ preventScroll: true });
    }
    return clear;
  }, [searchDay]);

  // 지도의 빈 곳을 누르거나, 핀이나 장소를 눌러 지도 카드가 뜨면 검색 카드를 닫는다
  useEffect(() => {
    const listeners = [map.addListener("click", closeCard), mapCard.addListener("content_changed", closeCard)];
    return () => listeners.forEach((listener) => listener.remove());
  }, [map, mapCard]);

  // 찾은 뒤 사용자가 지도를 옮기거나 확대하면 [이 지역 검색]을 띄운다
  useEffect(() => {
    if (!listOpen) {
      setMoved(false);
      return;
    }
    const onMove = () => {
      if (!appMoving.current) {
        setMoved(true);
      }
    };
    const listeners = [map.addListener("center_changed", onMove), map.addListener("zoom_changed", onMove)];
    return () => listeners.forEach((listener) => listener.remove());
  }, [map, listOpen]);

  // 결과 핀. 일정에 담은 곳은 일정 핀으로 보이니 뺀다. 핀을 누르면 목록에서 누른 것과 같다
  useEffect(() => {
    const placed = placedIds.split(",");
    const pins = places
      .filter(({ id }) => !placed.includes(id))
      .map(({ id, location }) => {
        const pin = createPin(location!, id === selectedId ? PICKED_PIN : PIN);
        pin.addListener("click", () => void showCard(id, location!));
        return pin;
      });
    return () =>
      pins.forEach((pin) => {
        google.maps.event.clearInstanceListeners(pin);
        pin.setMap(null);
      });
  }, [map, places, placedIds, selectedId]);

  // 일차 메뉴는 다른 곳을 누르거나 목록을 내리거나 Esc를 누르면 닫는다
  useEffect(() => {
    if (!menu) {
      return;
    }
    const close = (event: Event) => {
      if (!(event.target instanceof Element && event.target.closest(".map-search-menu"))) {
        setMenu(null);
      }
    };
    const closeByKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenu(null);
      }
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", closeByKey);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", closeByKey);
    };
  }, [menu]);

  useEffect(() => {
    if (notice === null) {
      return;
    }
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function createPin(position: google.maps.LatLng, { size, zIndex, picked }: typeof PIN): google.maps.Marker {
    return new google.maps.Marker({ map, position, icon: createSearchPinIcon(size, picked), zIndex });
  }

  // 앱이 지도를 움직인다. 멈출 때까지는 사용자가 옮긴 것으로 보지 않는다
  function moveMap(move: () => void) {
    appMoving.current = true;
    move();
    void waitForCameraIdle(map).then(() => {
      appMoving.current = false;
    });
  }

  function closeCard() {
    cardSeq.current += 1;
    card.current?.close();
    pickedPin.current?.setMap(null);
    pickedPin.current = null;
    setSelectedId(null);
  }

  // 친 글자, 결과 목록과 핀, 카드를 모두 지운다
  function clear() {
    searchSeq.current += 1;
    closeCard();
    setQuery("");
    setTyping(false);
    closeList();
    setNotice(null);
    setMenu(null);
  }

  function closeList() {
    setListOpen(false);
    setPlaces([]);
    listHostRef.current?.replaceChildren();
  }

  // 지금 담을 수 없으면 그 이유
  function blockedReason(): string | null {
    return latest.current.locked ? LOCKED : latest.current.dayOptions.length === 0 ? NO_OPEN_DAY : null;
  }

  // 장소 카드를 띄운다(지도에서 장소를 눌렀을 때와 같은 카드). 자리(position)를 모르면 이름으로 고른 것이라,
  // 카드를 보이지 않게 불러온 뒤 카드가 알려 주는 자리로 지도를 옮기고 핀을 찍어 보여 준다
  async function showCard(placeId: string, position: google.maps.LatLng | null) {
    mapCard.close();
    closeCard();
    setMenu(null);
    const seq = cardSeq.current;
    const content = buildPoiInfoContent({
      placeId,
      guideActions: (blockedReason() === null ? latest.current.dayOptions : []).map(({ dayIndex, label, direct }) => ({
        label,
        direct,
        onSelect: () => addToDay(dayIndex, placeId)
      }))
    });
    if (!card.current) {
      card.current = new google.maps.InfoWindow({
        maxWidth: 520,
        headerDisabled: true,
        pixelOffset: new google.maps.Size(0, -CARD_LIFT)
      });
      // Esc로 닫았을 때
      card.current.addListener("closeclick", closeCard);
    }
    card.current.setContent(content);
    if (position) {
      setSelectedId(placeId);
      card.current.setPosition(position);
      card.current.open({ map });
      const { side, top, bottom } = CARD_ROOM;
      const left = getCoveredWidth(map, RESULT_LIST) + side;
      moveMap(() => revealPoint(map, position, { left, right: side, top, bottom }));
      return;
    }

    content.classList.add("is-loading");
    const details = content.querySelector("gmp-place-details-compact") as HTMLElement & { place?: google.maps.places.Place };
    const loaded = new Promise<google.maps.LatLng | null>((resolve) => {
      details.addEventListener("gmp-load", () => resolve(details.place?.location ?? null), { once: true });
      details.addEventListener("gmp-error", () => resolve(null), { once: true });
    });
    card.current.setPosition(map.getCenter());
    card.current.open({ map });
    const location = await loaded;
    // 불러오는 동안 카드를 닫았거나 다른 곳을 골랐다
    if (seq !== cardSeq.current) {
      return;
    }
    if (!location) {
      closeCard();
      setNotice(SEARCH_ERROR);
      return;
    }
    pickedPin.current = createPin(location, PICKED_PIN);
    moveMap(() => centerVisibleMap(map, location, Math.max(map.getZoom()!, PLACE_ZOOM), getCoveredWidth(map)));
    card.current.setPosition(location);
    content.classList.remove("is-loading");
  }

  async function addToDay(day: number, placeId: string) {
    setMenu(null);
    if (adding.current.has(placeId)) {
      return;
    }
    const blocked = blockedReason();
    if (blocked !== null) {
      setNotice(blocked);
      return;
    }
    const reason = latest.current.placedReason(placeId);
    if (reason !== null) {
      closeCard();
      setNotice(reason);
      return;
    }
    adding.current.add(placeId);
    const place = await fetchPlaceById(placeId);
    adding.current.delete(placeId);
    if (!place) {
      setNotice(SEARCH_ERROR);
      return;
    }
    // 이름으로 골라 담았으면 다음 곳을 바로 칠 수 있게 칸을 비운다. 목록에서 담았으면 이어서 담게 그대로 둔다
    if (pickedPin.current) {
      setQuery("");
    }
    closeCard();
    latest.current.onAdd(day, place);
  }

  // Enter와 맨 위 줄: 친 말이 가리키는 곳에서 찾아 목록을 열고 지도를 결과에 맞춘다
  async function searchTop() {
    const seq = ++searchSeq.current;
    setTyping(false);
    setNotice(null);
    const area = getVisibleBounds(map, getCoveredWidth(map, RESULT_LIST));
    const search = await decideSearch(text, area, lastAnswer.current?.text === text ? lastAnswer.current : null);
    if (seq !== searchSeq.current) {
      return;
    }
    if (search === null) {
      closeCard();
      closeList();
      setNotice("찾는 곳이 없어요.");
      return;
    }
    hereWords.current = search.hereWords;
    await openList(search, seq, false);
  }

  // [이 지역 검색]: 보이는 지도 안에서만 다시 찾는다. 지도는 그대로 둔다
  async function searchHere() {
    const area = getVisibleBounds(map, getCoveredWidth(map, RESULT_LIST));
    await openList({ words: hereWords.current, where: { locationRestriction: area } }, ++searchSeq.current, true);
  }

  // 구글 결과 목록을 만들어 넣는다. 다 불러오면 그 목록, 불러오지 못하면 null.
  // 목록 하나를 만들 때마다 요금이 매겨진다(Places UI Kit Pro). 딸린 사진은 따로 매겨지지 않는다
  async function loadList(words: string, where: SearchArea): Promise<PlaceListElement | null> {
    const library = (await google.maps.importLibrary("places")) as unknown as PlaceListLibrary;
    const list = new library.AdvancedPlaceSearchElement({ selectable: true });
    list.className = "map-search-list";
    list.attributionPosition = "BOTTOM";
    const item = document.createElement("template");
    item.slot = "details-item";
    item.innerHTML = listItemHtml(addLabel);
    list.append(
      new library.PlaceTextSearchRequestElement({ textQuery: words, maxResultCount: SEARCH_RESULT_LIMIT, ...where }),
      item
    );
    list.addEventListener("gmp-click", (event) => pressAdd((event as PlaceListEvent).place.id), true);
    list.addEventListener("gmp-select", (event) => {
      const { id, location } = (event as PlaceListEvent).place;
      void showCard(id, location!);
    }, true);
    const loaded = new Promise<PlaceListElement | null>((resolve) => {
      list.addEventListener("gmp-load", () => resolve(list), { once: true });
      list.addEventListener("gmp-error", () => resolve(null), { once: true });
    });
    listHostRef.current!.replaceChildren(list);
    listHostRef.current!.scrollTop = 0;
    return loaded;
  }

  // 결과 목록을 새로 연다. keepView면 지도를 그대로 두고, 아니면 결과에 맞춘다
  async function openList({ words, where }: Pick<PlaceSearch, "words" | "where">, seq: number, keepView: boolean) {
    closeCard();
    setMenu(null);
    setNotice(null);
    setMoved(false);
    setPlaces([]);
    setListOpen(true);

    let list = await loadList(words, where);
    // 연결이 끊기면 한 번 더 연다
    if (list === null && seq === searchSeq.current) {
      list = await loadList(words, where);
    }
    if (seq !== searchSeq.current) {
      return;
    }
    if (list === null || list.places.length === 0) {
      closeList();
      setNotice(list === null ? SEARCH_ERROR : keepView ? "이 지도 안에는 없어요." : "찾는 곳이 없어요.");
      return;
    }
    const found = [...list.places];
    setPlaces(found);
    if (!keepView) {
      const covered = getCoveredWidth(map, RESULT_LIST);
      const zoom = map.getZoom()!;
      const points = found.map(({ location }) => location!);
      moveMap(() =>
        points.length === 1
          ? centerVisibleMap(map, points[0], Math.max(zoom, PLACE_ZOOM), covered)
          : fitVisibleMap(map, points, zoom, covered)
      );
    }
  }

  // 목록의 담는 버튼: 담을 날이 정해져 있으면 바로 담고, 아니면 버튼 아래(자리가 모자라면 위)에 일차 메뉴를 연다
  function pressAdd(placeId: string) {
    const { dayOptions: options } = latest.current;
    const reason = blockedReason();
    if (reason !== null) {
      setNotice(reason);
      return;
    }
    if (options[0].direct) {
      void addToDay(options[0].dayIndex, placeId);
      return;
    }
    const { x, y } = pressedAt.current;
    const height = options.length * MENU.row + MENU.padding;
    const fits = y + MENU.gap + height <= window.innerHeight;
    setSelectedId(placeId);
    setMenu({ placeId, left: x - MENU.shift, top: fits ? y + MENU.gap : y - height - MENU.gap });
  }

  function pickName({ placeId, name }: PlaceName) {
    searchSeq.current += 1;
    setQuery(name);
    setTyping(false);
    setNotice(null);
    closeList();
    void showCard(placeId, null);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const row = typing ? names[activeRow - 1] : undefined;
    if (row) {
      pickName(row);
    } else if (text) {
      void searchTop();
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      setTyping(false);
    } else if (showNames && (event.key === "ArrowDown" || event.key === "ArrowUp") && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const rows = names.length + 1;
      setActiveRow((current) => (current + (event.key === "ArrowDown" ? 1 : rows - 1)) % rows);
    }
  }

  const showNames = typing && focused && text !== "";
  const searching = query !== "" || listOpen;

  return (
    <>
      <div className="map-search">
        <form className={`map-search-box ${focused ? "is-focus" : ""}`} role="search" onSubmit={submit}>
          {searchDay ? <span className="map-search-day">{searchDay.day}일차에 담는 중</span> : null}
          <input
            ref={inputRef}
            value={query}
            placeholder="지도에서 장소 검색"
            aria-label={searchDay ? `${searchDay.day}일차에 담을 장소 검색` : "지도에서 장소 검색"}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            onChange={(event) => {
              setQuery(event.target.value);
              setTyping(true);
              setActiveRow(0);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onKeyDown={onKeyDown}
          />
          {searching || searchDay ? (
            // 먼저 친 글자와 결과를 지우고, 지울 것이 없으면 그날에 담기를 그만둔다
            <button
              type="button"
              aria-label={searching ? "검색 지우기" : `${searchDay!.day}일차에 담기 그만두기`}
              onClick={() => {
                if (searching) {
                  clear();
                } else {
                  onEndSearchDay();
                }
                inputRef.current!.focus();
              }}
            >
              <X aria-hidden="true" />
            </button>
          ) : null}
          <button type="submit" className="map-search-go" aria-label="검색">
            <Search aria-hidden="true" />
          </button>
        </form>

        {showNames ? (
          // 줄을 누르는 동안 입력 칸이 초점을 잃어 목록이 먼저 닫히지 않게 한다
          <ul className="map-search-names" onMouseDown={(event) => event.preventDefault()}>
            <li>
              <button type="button" className={activeRow === 0 ? "is-active" : ""} onClick={() => void searchTop()}>
                <Search aria-hidden="true" />
                <span>
                  <b>{text}</b>
                  <small>{region ? `${regionWords(region)} 모두 찾기` : "모두 찾기"}</small>
                </span>
              </button>
            </li>
            {names.map((row, index) => (
              <li key={row.placeId}>
                <button type="button" className={activeRow === index + 1 ? "is-active" : ""} onClick={() => pickName(row)}>
                  <MapPin aria-hidden="true" />
                  <span>
                    <b>{row.name}</b>
                    <small>{row.detail}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="map-search-body">
        {notice ? (
          <p className="map-search-notice" role="alert">
            {notice}
          </p>
        ) : null}
        <div
          ref={listHostRef}
          className={`map-search-results ${listOpen ? "" : "is-closed"}`}
          onPointerDownCapture={(event) => {
            pressedAt.current = { x: event.clientX, y: event.clientY };
          }}
          // 키보드로 누르면 그 가게 칸의 버튼 자리(왼쪽 아래)에 연다
          onKeyDownCapture={(event) => {
            const place = (event.target as Element).closest("gmp-advanced-place-item")?.getBoundingClientRect();
            if (place) {
              pressedAt.current = { x: place.left + 126, y: place.bottom - 27 };
            }
          }}
        />
      </div>

      {listOpen && moved ? (
        <button type="button" className="map-search-here" onClick={() => void searchHere()}>
          <Search aria-hidden="true" />이 지역 검색
        </button>
      ) : null}

      {menu ? (
        <div className="map-poi-guide-menu map-search-menu" role="menu" style={{ left: menu.left, top: menu.top }}>
          {dayOptions.map(({ dayIndex, label }, index) => (
            <button
              key={dayIndex}
              type="button"
              role="menuitem"
              className="map-poi-guide-menu-item"
              autoFocus={index === 0}
              onClick={() => void addToDay(dayIndex, menu.placeId)}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}
