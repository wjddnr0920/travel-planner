import { Sparkles } from "lucide-react";

import { AI_CREDITS_REFILL_HINT, useAiCredits } from "../lib/aiCredits";

// 머리글·상단 메뉴의 AI 플래닝 남은 횟수. 0회면 회색이다.
// 로그인하지 않았거나 횟수를 세지 않는 계정(마스터)이거나 횟수를 받지 못했으면 보이지 않는다
export default function AiCreditChip() {
  const credits = useAiCredits();
  if (credits === null || credits.unlimited) {
    return null;
  }
  return (
    <span className={`ai-credit-chip ${credits.balance === 0 ? "is-empty" : ""}`.trim()} title={AI_CREDITS_REFILL_HINT}>
      <Sparkles className="ai-credit-chip-icon" aria-hidden="true" />
      AI 플래닝 {credits.balance}회
    </span>
  );
}
