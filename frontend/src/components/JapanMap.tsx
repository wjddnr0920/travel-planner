import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";

import japanMapSvg from "../assets/japan_resize.svg?raw";
import {
  PREFECTURE_BY_VALUE,
  REGION_BY_ID,
  REGION_DATA,
  type PrefectureOption,
  type RegionId
} from "../lib/prefectures";

// 지도 그림(svg)에서 꺼낸 선. id가 "JP-도도부현 번호"이면 도도부현 조각이고, 나머지는 조각 위에 긋는 흰 경계선이다
const MAP_PATHS = Array.from(
  new DOMParser().parseFromString(japanMapSvg, "image/svg+xml").querySelectorAll<SVGPathElement>("path"),
  (path) => ({ id: path.id, d: path.getAttribute("d")!, fill: path.style.fill })
);
const PATH_BY_ID = new Map(MAP_PATHS.map((path) => [path.id, path]));
const BORDERS = MAP_PATHS.filter((path) => !path.id.startsWith("JP-"));

// 보여 줄 자리(지도 그림의 좌표). 조각이 끝에서 잘리지 않게 둘레를 조금 띄웠다. 비율은 japan.css의 .jp-map과 같아야 한다
const VIEW = { x: -5, y: -5, width: 713, height: 757 };

// 지도에 이름을 적는 대표 도시. x·y는 도시가 있는 자리(지도 그림의 좌표)이고, dx·dy는 거기서 이름표 가운데까지의 거리다.
// 거리의 단위는 지도 크기에 맞춰 커지고 줄어든다(japan.css의 --jp-map-unit)
const CITIES = [
  { name: "삿포로", prefecture: "홋카이도", x: 532, y: 114, dx: -74, dy: 4 },
  { name: "센다이", prefecture: "미야기", x: 535, y: 355, dx: 66, dy: 2 },
  { name: "도쿄", prefecture: "도쿄", x: 495, y: 489, dx: 84, dy: 14 },
  { name: "가나자와", prefecture: "이시카와", x: 342, y: 470, dx: -72, dy: -50 },
  { name: "나고야", prefecture: "아이치", x: 372, y: 531, dx: 22, dy: 50 },
  { name: "교토", prefecture: "교토", x: 298, y: 535, dx: -64, dy: -46 },
  { name: "오사카", prefecture: "오사카", x: 297, y: 560, dx: 46, dy: 88 },
  { name: "히로시마", prefecture: "히로시마", x: 150, y: 573, dx: -58, dy: -66 },
  { name: "마쓰야마", prefecture: "에히메", x: 168, y: 612, dx: 30, dy: 84 },
  { name: "후쿠오카", prefecture: "후쿠오카", x: 51, y: 624, dx: -26, dy: -54 }
].map((city) => ({ ...city, prefecture: PREFECTURE_BY_VALUE.get(city.prefecture)! }));

// 오키나와는 본토에서 떨어진 칸에 그려서, 이름표도 그 칸 안에 둔다
const OKINAWA = PREFECTURE_BY_VALUE.get("오키나와")!;

// 지도에 이름표가 있는 도도부현
const NAMED_CODES = new Set([...CITIES.map(({ prefecture }) => prefecture.code), OKINAWA.code]);

// 지도 그림의 좌표를 화면에서의 자리로 바꾼다
function mapPoint(x: number, y: number): CSSProperties {
  return { left: `${((x - VIEW.x) / VIEW.width) * 100}%`, top: `${((y - VIEW.y) / VIEW.height) * 100}%` };
}

function mapDistance(distance: number): string {
  return `calc(${distance} * var(--jp-map-unit))`;
}

interface JapanMapProps {
  openRegionId: RegionId | null;
  picked: PrefectureOption | null;
  onOpenRegion: (regionId: RegionId) => void;
  onPick: (prefecture: PrefectureOption) => void;
}

// 일본 지도. 조각을 누르면 그 지방을 열고, 열린 지방의 조각을 누르면 그 도도부현을 고른다. 도시 이름표는 바로 고른다.
// 조각은 마우스로만 누른다. 키보드로는 이름표, 지도 아래 지방 막대, 도도부현 카드로 고른다
export default function JapanMap({ openRegionId, picked, onOpenRegion, onPick }: JapanMapProps) {
  // 마우스로 가리키는 조각에서 누르면 골라지는 것의 이름과 마우스 자리
  const [pointed, setPointed] = useState<{ name: string; left: number; top: number } | null>(null);
  const pickedShapeRef = useRef<SVGPathElement>(null);
  const [pickedPoint, setPickedPoint] = useState<CSSProperties>();

  // 이름표가 없는 곳을 고르면 그 조각 가운데에 이름을 적는다. 조각의 자리는 그린 뒤에 잰다
  useLayoutEffect(() => {
    if (picked) {
      const { x, y, width, height } = pickedShapeRef.current!.getBBox();
      setPickedPoint(mapPoint(x + width / 2, y + height / 2));
    }
  }, [picked]);

  // 열린 지방에서는 도도부현, 그 밖에는 지방 이름을 마우스 옆에 보여 준다
  function pointAt(event: PointerEvent<SVGPathElement>, prefecture: PrefectureOption) {
    if (event.pointerType === "touch") {
      return;
    }
    const map = event.currentTarget.ownerSVGElement!.getBoundingClientRect();
    setPointed({
      name: prefecture.regionId === openRegionId ? prefecture.label : REGION_BY_ID.get(prefecture.regionId)!.label,
      left: event.clientX - map.left,
      top: event.clientY - map.top
    });
  }

  function pressShape(prefecture: PrefectureOption) {
    setPointed(null);
    if (prefecture.regionId === openRegionId) {
      onPick(prefecture);
    } else {
      onOpenRegion(prefecture.regionId);
    }
  }

  // 이름표는 고른 곳이면 파랗게, 열지 않은 지방이면 흐리게 둔다
  function nameClass(base: string, prefecture: PrefectureOption): string {
    if (prefecture === picked) {
      return `${base} is-picked`;
    }
    return openRegionId !== null && prefecture.regionId !== openRegionId ? `${base} is-faded` : base;
  }

  return (
    <div className="jp-map">
      <svg
        className={openRegionId ? "has-open-region" : undefined}
        viewBox={`${VIEW.x} ${VIEW.y} ${VIEW.width} ${VIEW.height}`}
        aria-hidden="true"
      >
        {REGION_DATA.map((region) => (
          <g
            key={region.id}
            className={`jp-map-region ${region.id === openRegionId ? "is-open" : ""}`.trim()}
            onPointerLeave={() => setPointed(null)}
          >
            {region.prefectures.map((prefecture) => {
              const { d, fill } = PATH_BY_ID.get(`JP-${prefecture.code}`)!;
              return (
                <path
                  key={prefecture.code}
                  d={d}
                  fill={fill}
                  onPointerMove={(event) => pointAt(event, prefecture)}
                  onClick={() => pressShape(prefecture)}
                />
              );
            })}
          </g>
        ))}
        {BORDERS.map(({ id, d }) => (
          <path key={id} className="jp-map-border" d={d} />
        ))}
        {picked ? (
          <path ref={pickedShapeRef} className="jp-map-picked" d={PATH_BY_ID.get(`JP-${picked.code}`)!.d} />
        ) : null}
      </svg>

      {CITIES.map(({ name, prefecture, x, y, dx, dy }) => (
        <div key={name} className={nameClass("jp-map-city", prefecture)} style={mapPoint(x, y)}>
          <span
            className="jp-map-city-line"
            style={{ width: mapDistance(Math.hypot(dx, dy)), transform: `rotate(${Math.atan2(dy, dx)}rad)` }}
          />
          <span className="jp-map-city-dot" />
          <button
            type="button"
            className="jp-map-name"
            style={{ left: mapDistance(dx), top: mapDistance(dy) }}
            onClick={() => onPick(prefecture)}
          >
            {name}
          </button>
        </div>
      ))}
      <div className={nameClass("jp-map-okinawa", OKINAWA)}>
        <button type="button" className="jp-map-name" onClick={() => onPick(OKINAWA)}>
          {OKINAWA.label}
        </button>
      </div>
      {picked && !NAMED_CODES.has(picked.code) ? (
        <div className="jp-map-city is-picked" style={pickedPoint}>
          <span className="jp-map-name">{picked.label}</span>
        </div>
      ) : null}
      {pointed ? (
        <span className="jp-map-pointed" style={{ left: pointed.left, top: pointed.top }} aria-hidden="true">
          {pointed.name}
        </span>
      ) : null}
    </div>
  );
}
