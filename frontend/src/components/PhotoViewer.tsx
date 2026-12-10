import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ExternalLink, X } from "lucide-react";

import type { PlacePhoto } from "../types";

// 장소 사진 크게 보기 창과 사진 출처.
// 카드·식당 정보의 사진을 누르면 원본 비율의 큰 사진과 찍은 사람, Google 지도 링크를 창으로 보여 준다

type OpenPhoto = (title: string, photo: PlacePhoto) => void;

const PhotoViewerContext = createContext<OpenPhoto | null>(null);

// 크게 보기 창을 여는 함수. PhotoViewerProvider 안의 화면에서 쓴다
export function usePhotoViewer(): OpenPhoto {
  return useContext(PhotoViewerContext)!;
}

// 사진 출처: "사진: 찍은 사람 · Google Maps". 찍은 사람 이름은 프로필 링크다
export function PhotoCredit({ photo }: { photo: PlacePhoto }) {
  return (
    <>
      사진:{" "}
      {photo.author_name ? (
        <>
          {photo.author_uri ? (
            <a href={photo.author_uri} target="_blank" rel="noopener noreferrer">
              {photo.author_name}
            </a>
          ) : (
            photo.author_name
          )}
          {" · "}
        </>
      ) : null}
      Google Maps
    </>
  );
}

interface ViewerPhoto {
  title: string;
  photo: PlacePhoto;
}

// 아래 화면에 크게 보기 창을 여는 함수를 주고, 연 사진을 창으로 보여 준다
export function PhotoViewerProvider({ children }: { children: ReactNode }) {
  const [viewer, setViewer] = useState<ViewerPhoto | null>(null);
  const open = useCallback<OpenPhoto>((title, photo) => setViewer({ title, photo }), []);
  const close = useCallback(() => setViewer(null), []);

  return (
    <PhotoViewerContext.Provider value={open}>
      {children}
      {viewer ? <PhotoViewer {...viewer} onClose={close} /> : null}
    </PhotoViewerContext.Provider>
  );
}

function PhotoViewer({ title, photo, onClose }: ViewerPhoto & { onClose: () => void }) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);

  // 열면 닫기 버튼에 초점을 두고, 닫으면 사진을 누른 버튼으로 돌려준다
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current!.focus();
    return () => opener?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div
      className="photo-viewer-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="photo-viewer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="photo-viewer-head">
          <h2 id={titleId}>{title}</h2>
          <button ref={closeRef} type="button" className="photo-viewer-close" aria-label="닫기" onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>
        <img className="photo-viewer-image" src={photo.large_url} alt={`${title} 사진`} />
        <div className="photo-viewer-foot">
          <span className="photo-viewer-credit">
            <PhotoCredit photo={photo} />
          </span>
          {photo.google_maps_uri ? (
            <a className="photo-viewer-link" href={photo.google_maps_uri} target="_blank" rel="noopener noreferrer">
              Google 지도에서 보기
              <ExternalLink aria-hidden="true" strokeWidth={2.4} />
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}
