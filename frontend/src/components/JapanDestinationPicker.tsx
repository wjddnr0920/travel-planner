import { useLayoutEffect, useState, type MouseEvent } from "react";
import { Check } from "lucide-react";

import travelSelectIllust from "../assets/travel_select_illust.png";
import { AI_CREDITS_EMPTY_NOTICE } from "../lib/aiCredits";
import {
  PREFECTURE_BY_VALUE,
  PREFECTURE_FEATURE_BY_CODE,
  REGION_BY_ID,
  REGION_DATA,
  toPrefectureImageSrc,
  type PrefectureOption,
  type RegionId
} from "../lib/prefectures";
import JapanMap from "./JapanMap";

// 도도부현이 이보다 많은 지방(주부 9곳)은 낮은 창에서 카드를 더 촘촘히 놓는다
const DENSE_CARDS_OVER = 8;

// 만들 방법을 고르면 할 일
interface StartPlanActions {
  onStartAiPlan: () => void;
  onStartManualPlan: () => void;
  // AI 플래닝 횟수를 다 써서 AI 추천 일정 만들기를 흐리게 둘지
  aiCreditsEmpty: boolean;
}

interface JapanDestinationPickerProps extends StartPlanActions {
  // 고른 도도부현(한국어 이름). 고르기 전이면 빈 문자열
  value: string;
  onChange: (prefecture: string) => void;
}

// 지방 색 동그라미
function RegionDot({ regionId }: { regionId: RegionId }) {
  return (
    <span
      className="jp-region-dot"
      style={{ background: `var(--jp-region-${regionId.replace("_", "-")})` }}
      aria-hidden="true"
    />
  );
}

// 만들 방법 고르기: AI 추천 일정이나 직접 일정
function StartPanel({
  prefecture,
  onStartAiPlan,
  onStartManualPlan,
  aiCreditsEmpty,
  onBack
}: StartPlanActions & { prefecture: PrefectureOption; onBack: () => void }) {
  return (
    <section className="jp-side jp-start" aria-label="만들 방법 고르기">
      <div className="jp-prefecture-start-panel">
        <div className="jp-prefecture-start-main">
          <div className="jp-prefecture-start-copy">
            <p className="jp-prefecture-start-title">{prefecture.label} 여행을 어떻게 시작할까요?</p>
            <p className="jp-prefecture-start-description">
              AI에게 일정을 맡기거나, <br />
              장소를 골라 직접 짤 수 있어요.
            </p>
          </div>
          <div className="jp-prefecture-start-visual">
            <img className="jp-prefecture-start-illust" src={travelSelectIllust} alt="" />
          </div>
        </div>

        <div className="jp-prefecture-start-actions">
          <div className="jp-prefecture-start-action-card is-ai">
            <button
              type="button"
              className="primary-button jp-prefecture-start-ai-button"
              disabled={aiCreditsEmpty}
              onClick={onStartAiPlan}
            >
              AI 추천 일정 만들기
            </button>
            {aiCreditsEmpty ? (
              <p className="jp-prefecture-start-helper">{AI_CREDITS_EMPTY_NOTICE}</p>
            ) : (
              <p className="jp-prefecture-start-helper">
                여행 스타일과 선호도를 입력하면
                <br />
                <span className="jp-prefecture-start-helper-highlight">AI가 맞춤 일정을 추천</span>해 드려요
              </p>
            )}
          </div>

          <div className="jp-prefecture-start-or-divider" aria-hidden="true">
            <span>또는</span>
          </div>

          <div className="jp-prefecture-start-action-card is-manual">
            <button
              type="button"
              className="secondary-button jp-prefecture-start-manual-button"
              onClick={onStartManualPlan}
            >
              직접 일정 만들기
            </button>
            <p className="jp-prefecture-start-helper jp-prefecture-start-helper--manual">
              <span className="jp-prefecture-start-helper-muted">추가 정보 입력 없이</span>
              <br />
              <strong>바로 일정을 직접 구성</strong>할 수 있어요
            </p>
          </div>
        </div>

        <button type="button" className="jp-prefecture-start-reset-button" onClick={onBack}>
          ← 여행지 다시 고르기
        </button>
      </div>
    </section>
  );
}

// 여행지 선택 화면의 본문. 지도나 지도 아래 막대에서 지방을 누르면 지도가 왼쪽으로 비켜서고 오른쪽에 그 지방의 도도부현 카드가 나온다.
// 도도부현을 고르고 [일정 만들기]를 누르면 카드 자리에서 만들 방법을 고른다
export default function JapanDestinationPicker({ value, onChange, ...startPlan }: JapanDestinationPickerProps) {
  const picked = PREFECTURE_BY_VALUE.get(value) ?? null;
  const [openedRegionId, setOpenedRegionId] = useState<RegionId | null>(null);
  // 고른 곳이 있으면 그 지방을 연다(홈이나 검색에서 골라도 열린다)
  const openRegionId = picked?.regionId ?? openedRegionId;
  const region = openRegionId === null ? null : REGION_BY_ID.get(openRegionId)!;
  // 만들 방법을 고르는 중인지
  const [isStarting, setIsStarting] = useState(false);

  // 만들 방법을 고르다 다른 곳을 고르면 카드로 돌아간다
  useLayoutEffect(() => setIsStarting(false), [value]);

  // 도도부현이 하나뿐인 지방(홋카이도)은 열면서 바로 고른다
  function openRegion(regionId: RegionId) {
    const { prefectures } = REGION_BY_ID.get(regionId)!;
    setOpenedRegionId(regionId);
    onChange(prefectures.length === 1 ? prefectures[0].value : "");
  }

  // 열려 있는 지방을 막대에서 한 번 더 누르면 고르기 전으로 돌아간다
  function closeRegion() {
    setOpenedRegionId(null);
    onChange("");
  }

  // 두 번 누르면 첫 번째만 받는다. 누르면 지도가 비켜서고 카드가 들어와서, 두 번째는 다른 곳을 누르게 된다
  function ignoreSecondClick(event: MouseEvent) {
    if (event.detail > 1) {
      event.stopPropagation();
    }
  }

  return (
    <div className={`jp-destination-picker ${region ? "is-open" : ""}`.trim()} onClickCapture={ignoreSecondClick}>
      <section className="jp-map-card" aria-label="일본 지도">
        {region ? null : <p className="jp-map-hint">지도에서 가고 싶은 곳을 눌러 주세요</p>}
        <JapanMap
          openRegionId={openRegionId}
          picked={picked}
          onOpenRegion={openRegion}
          onPick={(prefecture) => onChange(prefecture.value)}
        />
        <ul className="jp-region-bar" aria-label="지방">
          {REGION_DATA.map(({ id, label }) => (
            <li key={id}>
              <button
                type="button"
                className={`jp-region-bar-item ${id === openRegionId ? "is-open" : ""}`.trim()}
                aria-pressed={id === openRegionId}
                onClick={() => (id === openRegionId ? closeRegion() : openRegion(id))}
              >
                <RegionDot regionId={id} />
                {label}
              </button>
            </li>
          ))}
        </ul>
      </section>

      {picked && isStarting ? (
        <StartPanel prefecture={picked} {...startPlan} onBack={() => setIsStarting(false)} />
      ) : region ? (
        <section key={region.id} className="jp-side jp-prefectures" aria-label={`${region.label} 도도부현`}>
          <h3 className="jp-prefectures-title">
            <RegionDot regionId={region.id} />
            {region.label}
          </h3>
          <div className={`jp-prefecture-cards ${region.prefectures.length > DENSE_CARDS_OVER ? "is-dense" : ""}`.trim()}>
            {region.prefectures.map((prefecture) => (
              <button
                key={prefecture.code}
                type="button"
                className={`jp-prefecture-card ${prefecture === picked ? "is-picked" : ""}`.trim()}
                aria-pressed={prefecture === picked}
                onClick={() => onChange(prefecture.value)}
              >
                <span className="jp-prefecture-card-photo">
                  <img src={toPrefectureImageSrc(prefecture)} alt="" />
                  <strong>{prefecture.label}</strong>
                </span>
                <span className="jp-prefecture-card-spots">
                  {PREFECTURE_FEATURE_BY_CODE[prefecture.code].highlights.join(" · ")}
                </span>
                {prefecture === picked ? (
                  <span className="jp-prefecture-card-check" aria-hidden="true">
                    <Check />
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          <div className="jp-prefectures-foot">
            {picked ? (
              <p className="jp-prefectures-picked">
                <strong>{picked.label}</strong>
                {PREFECTURE_FEATURE_BY_CODE[picked.code].description}
              </p>
            ) : (
              <p className="jp-prefectures-guide">가고 싶은 곳을 골라 주세요</p>
            )}
            <button
              type="button"
              className="primary-button jp-prefectures-start"
              disabled={picked === null}
              onClick={() => setIsStarting(true)}
            >
              일정 만들기
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
