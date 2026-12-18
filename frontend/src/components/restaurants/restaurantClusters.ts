import type { Cluster, ClusterStats, Renderer } from "@googlemaps/markerclusterer";

import { attachHoverLabel } from "../googlePlanMap/markerHoverLabel";

// 식당 둘러보기 지도와 일정 지도의 식당 보기가 함께 쓰는 식당 마커 모양: 음식 그림 크기와 가까운 식당을 묶는 숫자 원

// 이 확대 정도까지만 가까운 식당을 숫자 원으로 묶는다. 더 확대하면 식당이 하나하나 음식 그림으로 보인다
export const CLUSTER_MAX_ZOOM = 14;
// 고른 식당의 음식 그림 크기(px)
export const SELECTED_MARKER_SIZE = 52;
// 숫자 원 색(주황)
const CLUSTER_COLOR = "#F97316";
const CLUSTER_HALO_COLOR = "rgba(249, 115, 22, 0.25)";

// 식당 자리에 찍는 음식 그림 크기(px). 그림은 숫자 원이 풀리는 확대 15부터 보이는데,
// 넓게 볼수록 작게 찍어 번화가에서 그림이 덜 겹치게 한다
export function restaurantMarkerSize(zoom: number): number {
  if (zoom < 16) {
    return 32;
  }
  if (zoom < 17) {
    return 36;
  }
  return 40;
}

const clusterIcons = new Map<number, google.maps.Icon>();

// 숫자 원 아이콘. 많은 마커는 SVG보다 PNG가 빨리 그려져 캔버스로 그린 PNG를 쓴다(화면 배율 2배로 그려 선명하게)
function createClusterIcon(size: number): google.maps.Icon {
  if (!clusterIcons.has(size)) {
    const canvas = document.createElement("canvas");
    canvas.width = size * 2;
    canvas.height = size * 2;
    const context = canvas.getContext("2d")!;
    context.beginPath();
    context.arc(size, size, size, 0, Math.PI * 2);
    context.fillStyle = CLUSTER_HALO_COLOR;
    context.fill();
    context.beginPath();
    context.arc(size, size, size - 9, 0, Math.PI * 2);
    context.fillStyle = CLUSTER_COLOR;
    context.fill();
    context.lineWidth = 4;
    context.strokeStyle = "#ffffff";
    context.stroke();
    clusterIcons.set(size, {
      url: canvas.toDataURL("image/png"),
      scaledSize: new google.maps.Size(size, size),
      anchor: new google.maps.Point(size / 2, size / 2),
      labelOrigin: new google.maps.Point(size / 2, size / 2)
    });
  }
  return clusterIcons.get(size)!;
}

// 가까운 식당 묶음: 곳 수가 많을수록 큰 원. 마우스를 올리면 "식당 n곳" 이름표를 띄운다.
// 다른 마커와 겹치는 순서는 지도마다 달라(식당 둘러보기는 식당 위, 일정 지도는 일정 핀 아래) 곳 수에 따라 받는다
export function createClusterRenderer(zIndex: (count: number) => number): Renderer {
  return {
    render: ({ count, position }: Cluster, _stats: ClusterStats, map: google.maps.Map) => {
      const marker = new google.maps.Marker({
        position,
        icon: createClusterIcon(count < 10 ? 36 : count < 50 ? 44 : 52),
        label: { text: String(count), color: "#ffffff", fontSize: "13px", fontWeight: "800" },
        title: `식당 ${count}곳`,
        zIndex: zIndex(count)
      });
      attachHoverLabel(marker, map);
      return marker;
    }
  };
}
