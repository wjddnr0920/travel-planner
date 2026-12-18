import { useState } from "react";

import type { TripTimes } from "../../types";
import TripTimeFields, { isCompleteTimes, timesDraft } from "./TripTimeFields";

interface TripTimesFormProps {
  // 지금 정한 시각. 정하지 않았으면 null
  times: TripTimes | null;
  entryDetail: string;
  departureDetail: string;
  onApply: (times: TripTimes) => void;
  onCancel: () => void;
}

// 여행 정보에서 시각을 바꾸는 칸. 날짜 바꾸기처럼 그 줄 아래에 펼쳐지고, 적용하면 일정에 반영한다
export default function TripTimesForm({ times, entryDetail, departureDetail, onApply, onCancel }: TripTimesFormProps) {
  const [draft, setDraft] = useState(() => timesDraft(times));

  return (
    <div className="trip-times-form">
      <TripTimeFields value={draft} entryDetail={entryDetail} departureDetail={departureDetail} onChange={setDraft} />
      <div className="trip-dates-actions">
        <button type="button" className="trip-secondary-button" onClick={onCancel}>
          취소
        </button>
        <button type="button" className="trip-primary-button" disabled={!isCompleteTimes(draft)} onClick={() => onApply(draft)}>
          적용
        </button>
      </div>
    </div>
  );
}
