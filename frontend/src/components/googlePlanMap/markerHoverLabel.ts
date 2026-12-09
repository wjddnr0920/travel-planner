// 지도 핀에 마우스를 올리면 핀 바로 위에 띄우는 이름표. 지도마다 이름표 하나를 두고 마우스를 올린 핀으로 옮긴다.
// 이름표 글은 핀의 title이다. 브라우저 기본 툴팁이 같이 뜨지 않게 마우스를 올린 동안만 title을 비운다
// (키보드·화면 읽기 프로그램이 읽는 핀 이름은 그대로 둔다).
// 핀이 많으면 구글이 핀을 한 장으로 그리고, 마우스를 올린 핀의 title을 지도 위 공용 칸에 따로 붙인다. 그 title도 지운다

// 핀 그림과 이름표 사이, 이름표와 지도 끝 사이(px)
const LABEL_GAP = 6;
const LABEL_EDGE = 8;

interface HoverLabel {
  show: (marker: google.maps.Marker) => void;
  hide: () => void;
}

const labelsByMap = new WeakMap<google.maps.Map, HoverLabel>();

function createHoverLabel(map: google.maps.Map): HoverLabel {
  const element = document.createElement("div");
  element.className = "map-hover-label";
  element.hidden = true;
  let current: { marker: google.maps.Marker; title: string } | null = null;

  const overlay = new google.maps.OverlayView();
  overlay.onAdd = () => {
    overlay.getPanes()!.floatPane.appendChild(element);
  };
  overlay.onRemove = () => {
    element.remove();
  };
  // 핀 그림 가운데 위에 띄운다. 지도 왼쪽·오른쪽 끝을 넘으면 안쪽으로 밀고, 위쪽 끝에 닿으면 핀 아래에 띄운다.
  // 지도를 옮기거나 확대할 때도 불린다. 마우스를 올린 채로 핀이 지도에서 빠지면(묶음이 바뀌는 등) 숨긴다
  overlay.draw = () => {
    if (!current || current.marker.getMap() !== map) {
      element.hidden = true;
      return;
    }
    const icon = current.marker.getIcon() as google.maps.Icon;
    const position = current.marker.getPosition()!;
    const projection = overlay.getProjection();
    const point = projection.fromLatLngToDivPixel(position)!;
    const inMap = projection.fromLatLngToContainerPixel(position)!;
    // 핀 그림 상자: 핀 자리에서 그림 앵커만큼 옮긴 곳
    const iconTop = -icon.anchor!.y;
    const iconCenterX = icon.scaledSize!.width / 2 - icon.anchor!.x;
    element.hidden = false;
    const width = element.offsetWidth;
    const height = element.offsetHeight;
    const centerX = inMap.x + iconCenterX;
    const shift =
      Math.max(0, LABEL_EDGE - (centerX - width / 2)) +
      Math.min(0, map.getDiv().clientWidth - LABEL_EDGE - (centerX + width / 2));
    const above = inMap.y + iconTop - LABEL_GAP - height >= LABEL_EDGE;
    const top = above ? iconTop - LABEL_GAP - height : iconTop + icon.scaledSize!.height + LABEL_GAP;
    element.style.left = `${point.x + iconCenterX + shift - width / 2}px`;
    element.style.top = `${point.y + top}px`;
  };
  overlay.setMap(map);

  // 이름표를 띄운 동안 지도 안에 그 핀의 title이 붙으면 지운다(한 장으로 그린 핀의 공용 칸).
  // 핀마다 따로 그린 칸(role=button)은 건드리지 않는다. 그 title은 핀 이름으로 남겨 둔다
  new MutationObserver((records) => {
    for (const { target } of records) {
      const element = target as Element;
      if (current && element.getAttribute("role") !== "button" && element.getAttribute("title") === current.title) {
        element.removeAttribute("title");
      }
    }
  }).observe(map.getDiv(), { subtree: true, attributes: true, attributeFilter: ["title"] });

  const hide = () => {
    if (current) {
      current.marker.setTitle(current.title);
      current = null;
    }
    element.hidden = true;
  };

  return {
    show(marker) {
      hide();
      const title = marker.getTitle() ?? "";
      current = { marker, title };
      element.textContent = title;
      marker.setTitle(null);
      overlay.draw();
    },
    hide
  };
}

// 핀에 이름표를 단다. 핀을 크게 찍는 mouseover가 있으면 그 뒤에 달아야 커진 그림 위에 띄운다
export function attachHoverLabel(marker: google.maps.Marker, map: google.maps.Map): void {
  let label = labelsByMap.get(map);
  if (!label) {
    label = createHoverLabel(map);
    labelsByMap.set(map, label);
  }
  const { show, hide } = label;
  marker.addListener("mouseover", () => show(marker));
  marker.addListener("mouseout", hide);
}

// 핀을 지울 때 부른다. 마우스를 올린 채로 핀이 사라지면 mouseout이 오지 않는다
export function hideHoverLabel(map: google.maps.Map): void {
  labelsByMap.get(map)?.hide();
}
