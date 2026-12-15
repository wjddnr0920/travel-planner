import { RotateCcw } from "lucide-react";

interface ReloadButtonProps {
  // 불러온 것이 아니라 확인한 것이면 "다시 확인하기"
  label?: string;
  // 이유 글 옆에 나란히 두는 작은 단추
  compact?: boolean;
  onClick: () => void;
}

// 서버에서 불러오거나 확인하지 못했다고 알리는 자리에 함께 두는 단추. 화면을 나가지 않고 그 자리에서 다시 시도한다
export default function ReloadButton({ label = "다시 불러오기", compact = false, onClick }: ReloadButtonProps) {
  return (
    <button type="button" className={`reload-button ${compact ? "is-compact" : ""}`.trim()} onClick={onClick}>
      <RotateCcw aria-hidden="true" />
      {label}
    </button>
  );
}
