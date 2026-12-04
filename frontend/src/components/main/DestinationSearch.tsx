import { useId, useState, type FormEvent, type KeyboardEvent, type RefObject } from "react";
import { ArrowRight, Map as MapIcon, Search } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

import { PREFECTURES, searchPrefectures } from "../../lib/prefectures";

// 바로 고르기에 보여 줄 지역. 오키나와는 식당 데이터가 적어(4곳) 넣지 않는다
const QUICK_PICK_LABELS = ["오사카", "도쿄", "교토", "후쿠오카", "홋카이도", "히로시마"];
const QUICK_PICKS = QUICK_PICK_LABELS.flatMap((label) => PREFECTURES.filter((prefecture) => prefecture.label === label));

// 여행 정보 입력 화면을 지도에서 지방을 고르는 단계부터 연다
const MAP_PICK_STATE = { stage: "destination" };

// 쓰는 화면에 따라 문구와 빈 검색 처리를 바꾼다.
// trip: 메인 화면에서 여행을 시작한다. 빈 검색은 지도에서 고르러 가고, 바로 고르기와 지도 링크를 보여 준다
// restaurants: 식당 둘러보기에서 지역을 고른다. 바로 아래에 지방별 목록이 있어 그 목록으로 안내한다
type SearchVariant = "trip" | "restaurants";

const VARIANT_TEXT: Record<SearchVariant, { label: string; submit: string; missedHint: string }> = {
  trip: { label: "어디로 떠나세요?", submit: "시작하기", missedHint: "지도에서 골라 주세요." },
  restaurants: { label: "어느 지역 식당을 볼까요?", submit: "식당 보기", missedHint: "아래 지방별 목록에서 골라 주세요." }
};

interface DestinationSearchProps {
  // 고른 도도부현(한국어 이름)
  onSelect: (prefecture: string) => void;
  // 메인 화면의 다른 시작 버튼이 이 입력창으로 옮겨 올 때 쓴다
  inputRef?: RefObject<HTMLInputElement>;
  variant?: SearchVariant;
}

// 지역 찾기: 이름·대표 명소로 찾는다. 메인 화면에서는 자주 가는 지역을 바로 고르거나 지도에서 고르러 갈 수도 있다
export default function DestinationSearch({ onSelect, inputRef, variant = "trip" }: DestinationSearchProps) {
  const navigate = useNavigate();
  const inputId = useId();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [isListOpen, setIsListOpen] = useState(false);
  // 키보드로 고르고 있는 후보. -1이면 고른 후보가 없다
  const [activeIndex, setActiveIndex] = useState(-1);
  // 맞는 지역이 없거나 검색어가 비었을 때 보여 주는 안내
  const [notice, setNotice] = useState<string | null>(null);
  const matches = searchPrefectures(query);
  const showList = isListOpen && matches.length > 0;
  const text = VARIANT_TEXT[variant];

  function changeQuery(value: string) {
    setQuery(value);
    setIsListOpen(true);
    setActiveIndex(-1);
    setNotice(null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      setIsListOpen(false);
      setActiveIndex(-1);
      return;
    }
    if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || matches.length === 0) {
      return;
    }
    event.preventDefault();
    setIsListOpen(true);
    const lastIndex = matches.length - 1;
    if (event.key === "ArrowDown") {
      setActiveIndex((current) => (current >= lastIndex ? 0 : current + 1));
    } else {
      setActiveIndex((current) => (current <= 0 ? lastIndex : current - 1));
    }
  }

  // 시작하기(Enter 포함): 고른 후보나 첫 후보로 시작한다.
  // 비어 있으면 메인 화면에서는 지도에서 고르게 하고, 식당 둘러보기에서는 아래 목록으로 안내한다
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!query.trim()) {
      if (variant === "restaurants") {
        setNotice("지역 이름을 입력하거나 아래 지방별 목록에서 골라 주세요.");
      } else {
        navigate("/trip-info", { state: MAP_PICK_STATE });
      }
      return;
    }
    if (matches.length === 0) {
      setNotice(`"${query.trim()}"에 맞는 지역을 찾지 못했어요. ${text.missedHint}`);
      return;
    }
    onSelect(matches[Math.max(activeIndex, 0)].prefecture.value);
  }

  return (
    <form className="main-search" onSubmit={handleSubmit}>
      <label className="main-search-label" htmlFor={inputId}>
        {text.label}
      </label>
      <div className="main-search-row">
        <div className="main-search-field">
          <Search className="main-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            role="combobox"
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={showList}
            aria-controls={listId}
            aria-activedescendant={showList && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
            placeholder="예: 오사카, 교토, 삿포로"
            value={query}
            onChange={(event) => changeQuery(event.target.value)}
            onKeyDown={handleKeyDown}
            onFocus={() => setIsListOpen(true)}
            onBlur={() => setIsListOpen(false)}
          />
          <ul id={listId} className="main-search-options" role="listbox" aria-label="찾은 지역" hidden={!showList}>
            {matches.map((match, index) => (
              <li
                key={match.prefecture.code}
                id={`${listId}-${index}`}
                className={`main-search-option ${index === activeIndex ? "is-active" : ""}`.trim()}
                role="option"
                aria-selected={index === activeIndex}
                // 누르는 동안 입력창이 포커스를 잃어 목록이 닫히지 않게 한다
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onSelect(match.prefecture.value)}
              >
                <span className="main-search-option-name">{match.prefecture.label}</span>
                <span className="main-search-option-hint">{match.hint}</span>
              </li>
            ))}
          </ul>
        </div>
        <button type="submit" className="main-search-submit">
          {text.submit}
          <ArrowRight aria-hidden="true" />
        </button>
      </div>
      {notice ? (
        <p className="main-search-missed" role="alert">
          {notice}
        </p>
      ) : null}

      {variant === "trip" ? (
        <>
          <div className="main-quick-picks">
            <span className="main-quick-picks-title">바로 고르기</span>
            {QUICK_PICKS.map((prefecture) => (
              <button key={prefecture.code} type="button" className="main-quick-pick" onClick={() => onSelect(prefecture.value)}>
                <span className={`main-region-dot main-region-dot--${prefecture.regionId.replace("_", "-")}`} aria-hidden="true" />
                {prefecture.label}
              </button>
            ))}
          </div>

          <Link className="main-map-link" to="/trip-info" state={MAP_PICK_STATE}>
            <MapIcon aria-hidden="true" />
            지도에서 지역 고르기
            <ArrowRight aria-hidden="true" />
          </Link>
        </>
      ) : null}
    </form>
  );
}
