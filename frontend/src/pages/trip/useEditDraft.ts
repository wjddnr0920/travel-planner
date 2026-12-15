import { useEffect, useRef, useState } from "react";

// 단계 화면(장소·직접 순서·AI 동선)의 편집본. 편집은 편집본에만 하고 [저장]할 때 서버에 저장한다.
// 저장된 문서가 바뀌면 편집본을 맞춘다.
// - 고친 것이 없으면 편집본도 따라간다(다시 불러오기, 실행이 끝남)
// - 고친 것이 있는데 다른 곳(다른 탭)에서 저장해 바뀌었으면 충돌이다. 이 화면의 저장(ownSave로 감싼다)으로 바뀐 것은 충돌이 아니다
// 편집본이 저장된 문서와 같아지면(최신으로 다시 불러오기, 덮어써 저장) 충돌이 풀린다
export function useEditDraft<T>(saved: T, isSame: (left: T, right: T) => boolean, initial: T = saved) {
  const [draft, setDraft] = useState(initial);
  const [conflict, setConflict] = useState(false);
  // 앞서 본 저장된 문서와, 이 화면이 저장하는 중인지
  const savedRef = useRef(saved);
  const ownSaveRef = useRef(false);

  useEffect(() => {
    const previous = savedRef.current;
    if (previous === saved) {
      return;
    }
    savedRef.current = saved;
    if (isSame(previous, saved)) {
      return;
    }
    if (isSame(draft, previous)) {
      setDraft(saved);
    } else if (!ownSaveRef.current && !isSame(draft, saved)) {
      setConflict(true);
    }
  }, [saved, draft, isSame]);

  useEffect(() => {
    if (isSame(draft, saved)) {
      setConflict(false);
    }
  }, [draft, saved, isSame]);

  // 이 화면의 저장. 저장한 응답으로 저장된 문서가 바뀌는 것은 충돌로 보지 않는다
  async function ownSave<R>(task: () => Promise<R>): Promise<R> {
    ownSaveRef.current = true;
    try {
      return await task();
    } finally {
      ownSaveRef.current = false;
    }
  }

  return { draft, setDraft, conflict, ownSave };
}
