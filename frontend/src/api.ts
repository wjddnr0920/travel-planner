import type { DraftPlanResponse, TripFormRequest } from "./types";

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "";

export async function createDraftPlan(payload: TripFormRequest): Promise<DraftPlanResponse> {
  const response = await fetch(`${API_BASE_URL}/api/trips/draft`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || "일정 생성 요청에 실패했습니다.");
  }

  return (await response.json()) as DraftPlanResponse;
}
