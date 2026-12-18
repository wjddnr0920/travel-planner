import { Utensils } from "lucide-react";

import type { MealType } from "../../types";

// 그날 끼니 하나: 비었으면 넣고, 식당이 있으면 바꾼다
export interface MealSeat {
  mealType: MealType;
  // 단추 글(예: "점심으로 넣기", "저녁 바꾸기")
  label: string;
}

interface MealSeatPromptProps {
  // 검색하거나 지도에서 고른 식당
  name: string;
  seats: MealSeat[];
  onPick: (mealType: MealType) => void;
  onCancel: () => void;
}

// 장소 추가나 지도에서 식당을 골랐을 때 어느 끼니에 넣을지 묻는 칸. 장소를 추가하던 자리에 나온다
export default function MealSeatPrompt({ name, seats, onPick, onCancel }: MealSeatPromptProps) {
  return (
    <div className="trip-seat-prompt" role="group" aria-label={`${name} 넣을 끼니`}>
      <p className="trip-seat-prompt-name">
        <Utensils aria-hidden="true" />
        {name}
      </p>
      <p className="trip-seat-prompt-help">식당은 점심이나 저녁으로 넣어요.</p>
      <div className="trip-seat-prompt-actions">
        {seats.map((seat) => (
          <button key={seat.mealType} type="button" className="trip-primary-button" onClick={() => onPick(seat.mealType)}>
            {seat.label}
          </button>
        ))}
        <button type="button" className="trip-secondary-button" onClick={onCancel}>
          취소
        </button>
      </div>
    </div>
  );
}
