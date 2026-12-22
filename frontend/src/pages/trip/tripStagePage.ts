import type { ReactNode } from "react";

import type { StopPhoto } from "../../lib/placePhotos";
import type { SavedRestaurant, TripWithRun } from "../../types";

// 단계 페이지가 공통으로 받는 값. 레일과 사이드바 위쪽(여행 제목·진행 상태)은 TripPlannerPage가 만든다
export interface TripStagePageProps {
  data: TripWithRun;
  // 지도에 보여 줄 일차와 일차 고르기. fitMap이 false면 지도를 그날 장소에 맞추지 않는다(식당 고르기처럼 지도를 따로 맞출 때)
  selectedDay: number;
  onSelectDay: (day: number, fitMap?: boolean) => void;
  // 일차를 고를 때마다 바뀌어 지도를 그날 장소에 맞춘다
  mapFitRequestId: number;
  // 지도의 전체 일정 보기(여행 전체 장소를 날 색으로 찍기)인지와 켜고 끄기. 일차를 고르면 꺼진다
  allDays: boolean;
  onToggleAllDays: () => void;
  // 레일을 그린다. 화면의 안내를 여는 함수를 넘기면 [도움말]을 둔다(일정 화면)
  rail: (onHelp?: () => void) => ReactNode;
  head: ReactNode;
  // 저장·만들기 요청이 처리 중인지
  actionPending: boolean;
  // 저장·만들기·다시 시도를 하지 못한 이유. 사이드바를 내려도 따라오는 저장 막대 아래에 보여 준다. 없으면 null
  actionError: string | null;
  // 저장·만들기 요청을 보낸다. 받아들이면 새 문서·실행을, 거절되면 이유(actionError)를 남기고 null을 돌려준다
  runAction: (request: () => Promise<TripWithRun>) => Promise<TripWithRun | null>;
  // 장소 ID로 카드 오른쪽 사진을 찾는다
  photoFor: (placeId: string) => StopPhoto;
  // 이 여행에 찜한 식당(찜한 순서, 일정의 찜한 식당 칸). 불러오기 전이거나 불러오지 못했으면 null
  savedRestaurants: SavedRestaurant[] | null;
  // 찜한 식당을 불러오지 못하거나 찜을 바꾸지 못한 이유
  savedError: string | null;
  // 찜한 식당을 불러오지 못했으면 다시 불러온다. 그 밖에는 없다
  onReloadSaved?: () => void;
  // 찜한 식당 ID(하트를 누르면 바로 바뀐다). 식당 고르기 창 맨 위 찜한 식당 묶음에 쓴다
  savedIds: ReadonlySet<string>;
  // 식당을 찜하거나 찜을 푼다(바로 바꿔 보여 주고 저장한다). 저장하지 못하면 되돌리고 false를 돌려준다
  onToggleSaved: (restaurantId: string) => Promise<boolean>;
  // 여행 지역의 식당 둘러보기를 연다. 지역에 식당이 없으면 없다
  onOpenBrowse?: () => void;
}
