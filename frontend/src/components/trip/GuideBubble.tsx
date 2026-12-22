import { X } from "lucide-react";

interface GuideBubbleProps {
  // 붙이는 자리: 지도 검색창 아래, 카드의 손잡이 아래
  place: "search" | "grip";
  text: string;
  onClose: () => void;
}

// 처음 한 번만 뜨는 파란 말풍선. 꼬리가 가리키는 자리 바로 아래에 붙고, 화면을 어둡게 하지 않아 그대로 쓰면서 본다
export default function GuideBubble({ place, text, onClose }: GuideBubbleProps) {
  return (
    <div className={`guide-bubble is-${place}`} role="status">
      {text}
      <button type="button" aria-label="안내 닫기" onClick={onClose}>
        <X aria-hidden="true" strokeWidth={3} />
      </button>
    </div>
  );
}
