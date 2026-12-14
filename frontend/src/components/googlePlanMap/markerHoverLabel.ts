// 지도 핀에 마우스를 올리면 핀 바로 위에 띄우는 이름표. 지도마다 이름표 하나를 두고 마우스를 올린 핀으로 옮긴다.
// 목록에서 고른 핀(고정한 핀)이 있으면 마우스를 올리지 않은 동안 그 핀에 띄워 둔다.
// 목록 카드에 마우스를 올려도 그 핀에 띄운다. 핀이 숫자 원으로 묶여 지도에 없으면 그림 없이 이름표만 띄우고
// 이름표 꼬리 끝으로 그 자리를 가리킨다. 띄울 자리가 지도 밖이면 숨긴다.
// 이름표 글은 핀의 title이다. 브라우저 기본 툴팁이 같이 뜨지 않게 마우스를 올린 동안만 title을 비운다
// (키보드·화면 읽기 프로그램이 읽는 핀 이름은 그대로 둔다).
// 핀이 많으면 구글이 핀을 한 장으로 그리고, 마우스를 올린 핀의 title을 지도 위 공용 칸에 따로 붙인다. 그 title도 지운다

// 핀 그림과 이름표 사이, 이름표와 지도 끝 사이(px)
const LABEL_GAP = 6;
const LABEL_EDGE = 8;
// 꼬리 달린 이름표의 몸통과 가리키는 자리 사이(px). 꼬리(map.css)가 이만큼 나와 끝이 그 자리에 닿는다
const TAIL_LENGTH = 7;

// 이름표를 띄운 곳: 핀(비워 둔 원래 title을 함께 둔다), 핀이 없는 자리(숫자 원으로 묶인 식당)
type LabelTarget =
  | { kind: "marker"; marker: google.maps.Marker; title: string }
  | { kind: "point"; position: google.maps.LatLng; text: string };

interface HoverLabel {
  show: (marker: google.maps.Marker) => void;
  showPoint: (position: google.maps.LatLngLiteral, text: string) => void;
  hide: () => void;
  pin: (marker: google.maps.Marker | null) => void;
}

const labelsByMap = new WeakMap<google.maps.Map, HoverLabel>();

function createHoverLabel(map: google.maps.Map): HoverLabel {
  const element = document.createElement("div");
  element.className = "map-hover-label";
  element.hidden = true;
  // 마우스를 올린 곳(핀이나 핀 없는 자리)과 목록에서 고른 핀
  let current: LabelTarget | null = null;
  let pinned: google.maps.Marker | null = null;

  const overlay = new google.maps.OverlayView();
  overlay.onAdd = () => {
    overlay.getPanes()!.floatPane.appendChild(element);
  };
  overlay.onRemove = () => {
    element.remove();
  };
  // 핀 그림 가운데 위에 띄운다. 핀이 없는 자리는 꼬리 끝이 그 자리에 닿게 띄운다. 지도 왼쪽·오른쪽 끝을 넘으면 안쪽으로 밀고
  // (꼬리는 제자리를 가리키게 반대로 옮긴다), 위쪽 끝에 닿으면 아래에 띄운다.
  // 지도를 옮기거나 확대할 때도 불린다. 띄운 핀이 지도에서 빠지거나(묶음이 바뀌는 등) 띄울 자리가 지도 밖이면 숨긴다
  overlay.draw = () => {
    const marker = current ? (current.kind === "marker" ? current.marker : null) : pinned;
    const projection = overlay.getProjection();
    // 이름표를 처음 띄울 때 아직 지도에 올라가지 않았으면 올라간 뒤 지도가 다시 부른다
    if (!projection || (!current && !pinned) || (marker && marker.getMap() !== map)) {
      element.hidden = true;
      return;
    }
    const position = current?.kind === "point" ? current.position : marker!.getPosition()!;
    const icon = marker ? (marker.getIcon() as google.maps.Icon) : null;
    const point = projection.fromLatLngToDivPixel(position)!;
    const inMap = projection.fromLatLngToContainerPixel(position)!;
    const mapWidth = map.getDiv().clientWidth;
    if (inMap.x < 0 || inMap.y < 0 || inMap.x > mapWidth || inMap.y > map.getDiv().clientHeight) {
      element.hidden = true;
      return;
    }
    // 핀 그림 상자: 핀 자리에서 그림 앵커만큼 옮긴 곳. 핀이 없는 자리는 크기 없는 점이고 꼬리만큼 띄운다
    const iconTop = icon ? -icon.anchor!.y : 0;
    const iconBottom = icon ? iconTop + icon.scaledSize!.height : 0;
    const iconCenterX = icon ? icon.scaledSize!.width / 2 - icon.anchor!.x : 0;
    const gap = icon ? LABEL_GAP : TAIL_LENGTH;
    element.hidden = false;
    element.classList.toggle("has-tail", !icon);
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const centerX = inMap.x + iconCenterX;
    const shift =
      Math.max(0, LABEL_EDGE - (centerX - width / 2)) + Math.min(0, mapWidth - LABEL_EDGE - (centerX + width / 2));
    const above = inMap.y + iconTop - gap - height >= LABEL_EDGE;
    element.classList.toggle("is-below", !above);
    element.style.setProperty("--tail-offset", `${-shift}px`);
    const top = above ? iconTop - gap - height : iconBottom + gap;
    element.style.left = `${point.x + iconCenterX + shift - width / 2}px`;
    element.style.top = `${point.y + top}px`;
  };
  overlay.setMap(map);

  // 이름표를 띄운 동안 지도 안에 그 핀의 title이 붙으면 지운다(한 장으로 그린 핀의 공용 칸).
  // 핀마다 따로 그린 칸(role=button)은 건드리지 않는다. 그 title은 핀 이름으로 남겨 둔다
  new MutationObserver((records) => {
    for (const { target } of records) {
      const element = target as Element;
      if (
        current?.kind === "marker" &&
        element.getAttribute("role") !== "button" &&
        element.getAttribute("title") === current.title
      ) {
        element.removeAttribute("title");
      }
    }
  }).observe(map.getDiv(), { subtree: true, attributes: true, attributeFilter: ["title"] });

  // 마우스를 올린 곳이 있으면 그곳에, 없으면 고정한 핀에 띄우고, 둘 다 없으면 숨긴다
  const render = () => {
    if (!current && !pinned) {
      element.hidden = true;
      return;
    }
    element.textContent = current ? (current.kind === "marker" ? current.title : current.text) : (pinned!.getTitle() ?? "");
    overlay.draw();
  };

  const hide = () => {
    if (current?.kind === "marker") {
      current.marker.setTitle(current.title);
    }
    current = null;
    render();
  };

  return {
    show(marker) {
      hide();
      const title = marker.getTitle() ?? "";
      current = { kind: "marker", marker, title };
      marker.setTitle(null);
      render();
    },
    showPoint(position, text) {
      hide();
      current = { kind: "point", position: new google.maps.LatLng(position), text };
      render();
    },
    hide,
    pin(marker) {
      pinned = marker;
      render();
    }
  };
}

function labelFor(map: google.maps.Map): HoverLabel {
  let label = labelsByMap.get(map);
  if (!label) {
    label = createHoverLabel(map);
    labelsByMap.set(map, label);
  }
  return label;
}

// 핀에 이름표를 단다. 핀을 크게 찍는 mouseover가 있으면 그 뒤에 달아야 커진 그림 위에 띄운다
export function attachHoverLabel(marker: google.maps.Marker, map: google.maps.Map): void {
  const { show, hide } = labelFor(map);
  marker.addListener("mouseover", () => show(marker));
  marker.addListener("mouseout", hide);
}

// 목록 카드에 마우스를 올리면 그 핀에 이름표를 띄운다(핀에 마우스를 올렸을 때와 같다). hideHoverLabel로 내린다
export function showHoverLabel(map: google.maps.Map, marker: google.maps.Marker): void {
  labelFor(map).show(marker);
}

// 핀이 숫자 원으로 묶여 지도에 없는 곳: 그림 없이 꼬리 달린 이름표로 그 자리를 가리킨다. hideHoverLabel로 내린다
export function showPointLabel(map: google.maps.Map, position: google.maps.LatLngLiteral, text: string): void {
  labelFor(map).showPoint(position, text);
}

// 마우스를 올린 곳의 이름표를 내린다. 핀을 지울 때도 부른다(마우스를 올린 채로 핀이 사라지면 mouseout이 오지 않는다)
export function hideHoverLabel(map: google.maps.Map): void {
  labelsByMap.get(map)?.hide();
}

// 목록에서 고른 핀에 이름표를 띄워 둔다(마우스를 올린 핀이 먼저다). null이면 내린다
export function pinHoverLabel(map: google.maps.Map, marker: google.maps.Marker | null): void {
  labelFor(map).pin(marker);
}
