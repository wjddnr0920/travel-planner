import type { ReactNode } from "react";

import type { TripWithRun } from "../../types";

// 단계 페이지가 공통으로 받는 값. 레일과 사이드바 위쪽(여행 제목·진행 상태·확정)은 TripPlannerPage가 만든다
export interface TripStagePageProps {
  data: TripWithRun;
  // 지도에 보여 줄 일차와 일차 고르기
  selectedDay: number;
  onSelectDay: (day: number) => void;
  // 일차를 고를 때마다 바뀌어 지도를 그날 장소에 맞춘다
  mapFitRequestId: number;
  rail: ReactNode;
  head: ReactNode;
}
