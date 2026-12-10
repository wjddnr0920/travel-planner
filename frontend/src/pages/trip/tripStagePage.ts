import type { ReactNode } from "react";

import type { StopPhoto } from "../../lib/placePhotos";
import type { TripWithRun } from "../../types";

// 단계 페이지가 공통으로 받는 값. 레일과 사이드바 위쪽(여행 제목·진행 상태)은 TripPlannerPage가 만든다
export interface TripStagePageProps {
  data: TripWithRun;
  // 지도에 보여 줄 일차와 일차 고르기. fitMap이 false면 지도를 그날 장소에 맞추지 않는다(식당 고르기처럼 지도를 따로 맞출 때)
  selectedDay: number;
  onSelectDay: (day: number, fitMap?: boolean) => void;
  // 일차를 고를 때마다 바뀌어 지도를 그날 장소에 맞춘다
  mapFitRequestId: number;
  rail: ReactNode;
  head: ReactNode;
  // 저장·확정 요청이 처리 중인지
  actionPending: boolean;
  // 저장·확정 요청을 보낸다. 받아들이면 새 문서·실행을, 거절되면 이유를 보여 주고 null을 돌려준다
  runAction: (request: () => Promise<TripWithRun>) => Promise<TripWithRun | null>;
  // 장소 ID로 카드 오른쪽 사진을 찾는다
  photoFor: (placeId: string) => StopPhoto;
}
