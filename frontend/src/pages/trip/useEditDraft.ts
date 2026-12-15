import { useEffect, useLayoutEffect, useRef, useState } from "react";

// 단계 화면(장소·직접 순서·AI 동선)의 편집본. 편집은 편집본에만 하고 [저장]할 때 서버에 저장한다.
// 저장된 문서가 바뀌면 편집본을 맞춘다.
// - 고친 것이 없으면 편집본도 따라간다(다시 불러오기, 실행이 끝남)
// - 고친 것이 있는데 다른 곳(다른 탭)에서 저장해 바뀌었으면 충돌이고 onConflict를 부른다.
//   이 화면의 저장(ownSave로 감싼다)으로 바뀐 것은 충돌이 아니다
// 편집본이 저장된 문서와 같아지면(최신으로 다시 불러오기, 덮어써 저장) 충돌이 풀린다
// unsaved는 처음 저장하기 전의 직접 일정(초안)의 편집본이다. 이것으로 시작하고, 저장해 여행이 생기면(없어지면) 저장된 문서로 맞춘다
export function useEditDraft<T>(
  saved: T,
  isSame: (left: T, right: T) => boolean,
  onConflict: () => void,
  unsaved: T | null = null
) {
  const [draft, setDraft] = useState(unsaved ?? saved);
  const [conflict, setConflict] = useState(false);
  // 앞서 본 저장된 문서와 그때 저장하기 전의 초안이었는지, 이 화면이 저장하는 중인지
  const savedRef = useRef(saved);
  const isUnsaved = unsaved !== null;
  const wasUnsavedRef = useRef(isUnsaved);
  const ownSaveRef = useRef(false);

  // 저장된 문서만 바뀐 화면(맞추기 전)이 잠깐 보이지 않게 화면을 칠하기 전에 맞춘다
  useLayoutEffect(() => {
    const previous = savedRef.current;
    if (previous === saved) {
      return;
    }
    savedRef.current = saved;
    if (wasUnsavedRef.current && !isUnsaved) {
      wasUnsavedRef.current = false;
      setDraft(saved);
      return;
    }
    if (isSame(previous, saved)) {
      return;
    }
    if (isSame(draft, previous)) {
      setDraft(saved);
    } else if (!ownSaveRef.current && !isSame(draft, saved)) {
      setConflict(true);
      onConflict();
    }
  }, [saved, isUnsaved, draft, isSame, onConflict]);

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
