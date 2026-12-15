// 브라우저 탭 제목. 탭이 좁으면 앞부분만 보이므로 화면 이름을 앞에, plate를 맨 뒤에 둔다(예: "내 여행 · plate")

import { useEffect } from "react";

// 지금 화면의 탭 제목을 정한다. 화면마다 한 번씩 부르고, 이름 없이 부르면(첫 화면, 여행을 불러오기 전) plate만 보인다
export function usePageTitle(...names: string[]) {
  const title = [...names, "plate"].join(" · ");
  useEffect(() => {
    document.title = title;
  }, [title]);
}
