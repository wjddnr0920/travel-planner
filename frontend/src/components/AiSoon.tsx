import { useState, type ReactNode } from "react";
import { Sparkles } from "lucide-react";
import { createPortal } from "react-dom";

import { AI_ENABLED } from "../lib/aiFeatures";
import { useDrawerKeyboard } from "../lib/useDrawerKeyboard";

interface AiSoonBadgeProps {
  // 버튼의 오른쪽 위 모서리에 걸쳐 붙일지. 버튼 크기가 그대로라 줄이 바뀌지 않는다
  corner?: boolean;
}

// AI 기능을 아직 쓸 수 없을 때 AI 버튼과 소개 글에 붙이는 표시. 쓸 수 있으면 아무것도 그리지 않는다
export function AiSoonBadge({ corner = false }: AiSoonBadgeProps) {
  return AI_ENABLED ? null : <span className={`trip-badge ${corner ? "is-corner" : ""}`.trim()}>개발 중</span>;
}

// AI 기능을 아직 쓸 수 없을 때 AI 버튼을 누르면 뜨는 창
function AiSoonDialog({ onClose }: { onClose: () => void }) {
  const { panelRef, closeButtonRef, onKeyDown } = useDrawerKeyboard({ open: true, onClose });
  return createPortal(
    <div
      className="login-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        ref={panelRef}
        className="login-dialog ai-soon-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-soon-title"
        onKeyDown={onKeyDown}
      >
        <Sparkles className="ai-soon-dialog-icon" aria-hidden="true" />
        <h2 id="ai-soon-title">AI 기능은 아직 개발 중이에요</h2>
        <button ref={closeButtonRef} type="button" className="trip-primary-button" onClick={onClose}>
          확인
        </button>
      </section>
    </div>,
    document.body
  );
}

// AI 버튼으로 여는 '개발 중' 창
export function useAiSoonDialog(): { aiSoonDialog: ReactNode; openAiSoonDialog: () => void } {
  const [open, setOpen] = useState(false);
  return {
    aiSoonDialog: open ? <AiSoonDialog onClose={() => setOpen(false)} /> : null,
    openAiSoonDialog: () => setOpen(true)
  };
}
