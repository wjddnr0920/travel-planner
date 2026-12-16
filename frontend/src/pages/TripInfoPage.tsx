import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Building2,
  CalendarDays,
  Check,
  ChevronRight,
  Clock,
  Compass,
  Gauge,
  MapPin,
  Plane,
  PlaneLanding,
  PlaneTakeoff,
  Sparkles,
  X
} from "lucide-react";
import { NavigationType, useLocation, useNavigate, useNavigationType } from "react-router-dom";

import { ApiError, checkTripDays, createTrip, listAirportDirectory } from "../api";
import AirportDropdownField from "../components/AirportDropdownField";
import type { AirportOption, AirportSelectionTarget } from "../components/AirportPickerDrawer";
import DateRangeCalendar, { rangePickHint } from "../components/DateRangeCalendar";
import DateRangeField from "../components/DateRangeField";
import JapanDestinationPicker from "../components/JapanDestinationPicker";
import PlaceAutocompleteInput from "../components/PlaceAutocompleteInput";
import ReloadButton from "../components/ReloadButton";
import TimeSpinnerField from "../components/TimeSpinnerField";
import LoginDialog from "../components/auth/LoginDialog";
import {
  AI_CREDITS_EMPTY_NOTICE,
  aiCreditsEmpty,
  lastCreditNotice,
  refreshAiCredits,
  useAiCredits
} from "../lib/aiCredits";
import { dropKeptBeforeSignIn, keptBeforeSignIn, takeSignInOutcome, useAuth } from "../lib/auth";
import { keepForSignIn, TRIP_INFO_KEPT } from "../lib/googleSignIn";
import { useBeforeUnloadWarning, useLeaveConfirm } from "../lib/leaveGuards";
import { usePageTitle } from "../lib/pageTitle";
import { MAX_TRIP_DAYS } from "../lib/placesDraft";
import {
  HOTEL_PLACE_TYPES,
  PACE_OPTIONS,
  PACE_VALUE_BY_OPTION,
  STYLE_OPTIONS,
  STYLE_VALUE_BY_OPTION,
  toAirportOptions
} from "../lib/plannerHelpers";
import { PREFECTURE_BY_VALUE } from "../lib/prefectures";
import { PLACE_LOAD_ERROR, toSelectedPlace, type AutocompletePlace } from "../lib/selectedPlace";
import { DRAFT_TRIP_ID, startTripDraft } from "../lib/tripDraft";
import { formatMonthDay } from "../lib/tripFormat";
import type { SelectedPlace, TripCreateRequest, TripDay } from "../types";

type TripInfoStage = "destination" | "prefecture" | "details";
const TRIP_INFO_STEPS: Array<{ stage: TripInfoStage; label: string }> = [
  { stage: "destination", label: "지방 선택" },
  { stage: "prefecture", label: "도도부현 선택" },
  { stage: "details", label: "여행 정보 입력" }
];
const STYLE_OPTION_DESCRIPTIONS: Record<string, string> = {
  "도심 위주": "도시의 명소와 번화가 중심",
  "균형 있게": "도시와 근교를 적절히",
  "근교 위주": "자연과 한적한 곳 중심"
};
const PACE_OPTION_DESCRIPTIONS: Record<string, string> = {
  "빼곡한 일정 선호": "많은 곳을 효율적으로",
  "여유로운 일정 선호": "느긋하게 깊이 있게"
};
const AIRPORT_TARGET_LABELS: Record<AirportSelectionTarget, string> = {
  arrival: "입국 공항",
  departure: "출국 공항"
};
// 공항 창에서 반대쪽 칸에도 같은 공항을 넣는 체크의 문구
const AIRPORT_SYNC_LABELS: Record<AirportSelectionTarget, string> = {
  arrival: "출국 공항도 같은 공항으로 변경",
  departure: "입국 공항도 같은 공항으로 변경"
};

// 날짜·시각 입력이 멈춘 뒤 일차 판정을 요청하기까지 기다리는 시간(ms)
const TRIP_DAYS_CHECK_DELAY_MS = 400;

// 입력 폼에서 나갈 때(앞 단계로 가거나 다른 페이지로 갈 때) 입력한 것이 있으면 묻는 말
const LEAVE_MESSAGE = "지금 나가면 입력한 여행 정보가 사라져요. 나갈까요?";

// 세부 정보 단계의 입력. 날짜는 YYYY-MM-DD, 시각은 HH:MM(일본 현지)
interface TripDetails {
  entryDate: string;
  entryTime: string;
  departureDate: string;
  departureTime: string;
  dailyStartTime: string;
  dailyEndTime: string;
  visitPlaces: SelectedPlace[];
  reservedHotel: SelectedPlace | null;
  airports: Record<AirportSelectionTarget, AirportOption | null>;
  styleOption: string;
  paceOption: string;
}

const INITIAL_DETAILS: TripDetails = {
  entryDate: "",
  entryTime: "",
  departureDate: "",
  departureTime: "",
  dailyStartTime: "09:00",
  dailyEndTime: "21:00",
  visitPlaces: [],
  reservedHotel: null,
  airports: { arrival: null, departure: null },
  styleOption: "",
  paceOption: ""
};

// 구글에 로그인하러 떠날 때 적어 두는 것: 고른 여행지, 보던 단계, 입력 폼
interface KeptTripInfo {
  destination: string;
  stage: TripInfoStage;
  details: TripDetails;
}

// 일차 판정: 날짜·시각 입력 전, 확인 중, 판정 완료, 입력 오류
type TripDaysCheck =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ready"; days: TripDay[] }
  // canRetry: 날짜·시각이 잘못된 것이 아니라 확인하지 못한 것이라, 그대로 다시 확인할 수 있는지
  | { status: "error"; message: string; canRetry: boolean };

// 시각 칸. 여는 창의 이름과 입력 칸 이름이 같다
type TimeField = "entryTime" | "departureTime" | "dailyStartTime" | "dailyEndTime";
// 날짜·시각·공항 선택 창은 한 번에 하나만 연다
type PickerKey = "dates" | TimeField | AirportSelectionTarget;

// 방문 기록에 적힌 단계 중 지금 열 수 있는 단계. 도도부현 선택은 지방을 고른 뒤, 입력 폼은 도도부현을 고른 뒤에 연다.
// 새로고침하면 고른 것이 사라지고, 고른 것을 바꾼 뒤 뒤로 가기로 예전 단계에 올 수도 있다. 단계가 적히지 않은 기록은 도도부현 선택으로 본다
function openableStage(requested: TripInfoStage | undefined, destination: string): TripInfoStage {
  if (destination === "") {
    return "destination";
  }
  if (requested === undefined || (requested === "details" && !PREFECTURE_BY_VALUE.has(destination))) {
    return "prefecture";
  }
  return requested;
}

// 이동만 하는 날 안내. 활동할 시간이 없는 날은 입국일(공항 → 숙소)과 출국일(숙소 → 공항)에만 생긴다
function describeMoveOnlyDays(days: TripDay[]): string | null {
  const first = days[0];
  const last = days[days.length - 1];
  if (days.length === 1) {
    return first.move_only ? "입국과 출국 사이에 활동할 시간이 없어요." : null;
  }
  if (first.move_only && last.move_only) {
    return `1일차는 공항 → 숙소, ${last.day}일차는 숙소 → 공항 이동만 해요.`;
  }
  if (first.move_only) {
    return `입국이 늦어 1일차(${formatMonthDay(first.travel_date)})에는 공항 → 숙소 이동만 해요.`;
  }
  if (last.move_only) {
    return `출국이 일러 ${last.day}일차(${formatMonthDay(last.travel_date)})에는 숙소 → 공항 이동만 해요.`;
  }
  return null;
}

function buildTripRequest(prefecture: string, details: TripDetails): TripCreateRequest {
  return {
    entry_date: details.entryDate,
    entry_time: details.entryTime,
    departure_date: details.departureDate,
    departure_time: details.departureTime,
    daily_start_time: details.dailyStartTime,
    daily_end_time: details.dailyEndTime,
    prefecture,
    pace: PACE_VALUE_BY_OPTION[details.paceOption],
    style: STYLE_VALUE_BY_OPTION[details.styleOption],
    visit_places: details.visitPlaces,
    reserved_hotel: details.reservedHotel,
    entry_airport_code: details.airports.arrival?.code ?? null,
    departure_airport_code: details.airports.departure?.code ?? null
  };
}

export interface TripInfoPageProps {
  // 고른 여행지: 지방만 골랐으면 지방 이름, 도도부현까지 골랐으면 도도부현 이름, 고르기 전이면 빈 문자열
  destination: string;
  onChangeDestination: (destination: string) => void;
}

export default function TripInfoPage({ destination, onChangeDestination }: TripInfoPageProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const auth = useAuth();
  usePageTitle("새 여행 만들기");
  // AI 플래닝 횟수를 다 썼으면 AI 추천 일정 만들기를 흐리게 둔다(로그인하지 않았으면 횟수를 몰라 막지 않는다)
  const credits = useAiCredits();
  const creditsEmpty = aiCreditsEmpty(credits);
  // 달력에서 고를 수 있는 최대 일수. AI로 만들 수 있는 일수는 서버가 횟수와 함께 알려 준다.
  // 받지 못했으면 여행 최대 일수까지 고르게 두고, 만들 때 서버가 넘는 기간을 이유와 함께 거절한다
  const maxTripDays = credits?.max_trip_days ?? MAX_TRIP_DAYS;
  // 로그인하지 않고 AI 추천 일정 버튼을 눌러 띄운 로그인 창에서, 로그인하면 이어서 할 일:
  // 지역 고르기의 버튼이면 입력 폼으로 넘어가기(details), 입력 폼 맨 아래 버튼이면 입력한 그대로 만들기(create)
  const [loginNext, setLoginNext] = useState<"details" | "create" | null>(null);
  // 구글에 다녀왔지만 로그인하지 못해 다시 연 로그인 창인지
  const [loginFailed, setLoginFailed] = useState(false);
  const navigationType = useNavigationType();
  // 구글에 로그인하러 다녀온 화면이면 떠나기 전의 단계와 입력을 되살린다(돌아온 주소에는 단계가 적혀 있지 않다)
  const [kept] = useState(() => keptBeforeSignIn<KeptTripInfo>(TRIP_INFO_KEPT));
  const [keptStage, setKeptStage] = useState(kept?.stage);
  const locationStage = (location.state as { stage?: TripInfoStage } | null)?.stage;
  const requestedStage = locationStage ?? keptStage;
  const stage = openableStage(requestedStage, destination);
  const [details, setDetails] = useState<TripDetails>(kept?.details ?? INITIAL_DETAILS);
  // 입력한 게 있는지(날짜·시각, 장소, 숙소, 공항, 스타일, 페이스 중 하나라도 바꿨는지). 있으면 입력 폼에서 나갈 때 묻는다
  const formDirty = JSON.stringify(details) !== JSON.stringify(INITIAL_DETAILS);
  // 만든 여행 화면으로 옮겨 갈 때는 묻지 않는다
  const leavingToTripRef = useRef(false);
  useLeaveConfirm(
    ({ nextLocation }) =>
      formDirty &&
      !leavingToTripRef.current &&
      (nextLocation.pathname !== location.pathname || nextLocation.state?.stage !== "details"),
    LEAVE_MESSAGE
  );
  useBeforeUnloadWarning(formDirty);
  const [openPicker, setOpenPicker] = useState<PickerKey | null>(null);
  const [tripDaysCheck, setTripDaysCheck] = useState<TripDaysCheck>({ status: "idle" });
  // 날짜를 확인하지 못해 다시 확인할 때마다 늘린다
  const [tripDaysAttempt, setTripDaysAttempt] = useState(0);
  const [visitPlaceError, setVisitPlaceError] = useState<string | null>(null);
  const [hotelError, setHotelError] = useState<string | null>(null);
  const [airportOptions, setAirportOptions] = useState<AirportOption[]>([]);
  const [airportOptionsDestination, setAirportOptionsDestination] = useState<string | null>(null);
  const [isAirportLoading, setIsAirportLoading] = useState(false);
  const [airportLoadError, setAirportLoadError] = useState<string | null>(null);
  // 공항 목록을 불러오지 못해 다시 불러올 때마다 늘린다
  const [airportLoadAttempt, setAirportLoadAttempt] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const currentStepIndex = TRIP_INFO_STEPS.findIndex((item) => item.stage === stage);

  // 화면의 단추로 단계를 옮기거나 이 페이지로 들어오면(PUSH) 맨 위에서 시작한다.
  // 브라우저 뒤로·앞으로 가기(POP)는 브라우저가 기억한 자리로 돌아간다
  useLayoutEffect(() => {
    if (navigationType === NavigationType.Push) {
      window.scrollTo(0, 0);
    }
  }, [location.key, navigationType]);

  // 열 수 없어 앞 단계를 보여 주면 방문 기록의 단계도 바꿔 둔다. 그대로 두면 여행지를 고르는 사이 적혀 있던 단계로 넘어간다
  useEffect(() => {
    if (locationStage !== stage) {
      navigate("/trip-info", { replace: true, state: { stage } });
    }
  }, [locationStage, stage, navigate]);

  // 구글로 떠나면 고른 여행지·단계·입력을 함께 적어 둔다
  const keepRef = useRef<KeptTripInfo>({ destination, stage, details });
  keepRef.current = { destination, stage, details };
  useEffect(() => keepForSignIn(TRIP_INFO_KEPT, () => keepRef.current), []);

  // 되살렸으면 적어 둔 것은 지운다. 되살린 단계는 주소에 적힌 뒤부터 쓰지 않는다(이 화면을 새로 열면 처음부터 시작한다)
  useEffect(() => dropKeptBeforeSignIn(TRIP_INFO_KEPT), []);
  useEffect(() => {
    if (locationStage !== undefined) {
      setKeptStage(undefined);
    }
  }, [locationStage]);

  // 앞 단계로 나가도 다른 페이지로 나갈 때처럼 입력한 것을 모두 비운다
  useEffect(() => {
    if (stage !== "details") {
      setDetails(INITIAL_DETAILS);
      setOpenPicker(null);
      setVisitPlaceError(null);
      setHotelError(null);
      setSubmitError(null);
    }
  }, [stage]);

  // 날짜·시각이 모두 채워지면 일차별 활동 가능 시간과 이동만 하는 날을 판정한다
  const { entryDate, entryTime, departureDate, departureTime, dailyStartTime, dailyEndTime } = details;
  useEffect(() => {
    if (![entryDate, entryTime, departureDate, departureTime, dailyStartTime, dailyEndTime].every(Boolean)) {
      setTripDaysCheck({ status: "idle" });
      return;
    }

    const controller = new AbortController();
    setTripDaysCheck({ status: "checking" });
    const timer = window.setTimeout(() => {
      checkTripDays(
        {
          entry_date: entryDate,
          entry_time: entryTime,
          departure_date: departureDate,
          departure_time: departureTime,
          daily_start_time: dailyStartTime,
          daily_end_time: dailyEndTime
        },
        controller.signal
      )
        .then((days) => setTripDaysCheck({ status: "ready", days }))
        .catch((error: unknown) => {
          if (controller.signal.aborted) {
            return;
          }
          setTripDaysCheck({
            status: "error",
            message: error instanceof Error ? error.message : "여행 기간을 확인하지 못했어요.",
            canRetry: !(error instanceof ApiError && error.status === 422)
          });
        });
    }, TRIP_DAYS_CHECK_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [entryDate, entryTime, departureDate, departureTime, dailyStartTime, dailyEndTime, tripDaysAttempt]);

  // 공항 칸을 처음 열 때 공항 목록을 불러온다. 추천 공항은 여행 지역에 따라 달라서 지역이 바뀌면 다시 계산한다
  const isAirportPickerOpen = openPicker === "arrival" || openPicker === "departure";
  useEffect(() => {
    if (!isAirportPickerOpen || airportOptionsDestination === destination) {
      return;
    }

    const controller = new AbortController();
    setIsAirportLoading(true);
    setAirportLoadError(null);
    listAirportDirectory(controller.signal)
      .then((rows) => toAirportOptions(rows, destination, controller.signal))
      .then((options) => {
        setAirportOptions(options);
        setAirportOptionsDestination(destination);
        setIsAirportLoading(false);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        setAirportLoadError(error instanceof Error ? error.message : "공항 목록을 불러오지 못했어요.");
        setIsAirportLoading(false);
      });

    return () => controller.abort();
  }, [isAirportPickerOpen, airportOptionsDestination, destination, airportLoadAttempt]);

  function updateDetails(changes: Partial<TripDetails>) {
    setDetails((previous) => ({ ...previous, ...changes }));
  }

  function togglePicker(picker: PickerKey) {
    setOpenPicker((previous) => (previous === picker ? null : picker));
  }

  function closePicker() {
    setOpenPicker(null);
  }

  // 단계를 옮길 때마다 브라우저 기록을 남긴다. 뒤로 가기는 앞 단계로, 앞으로 가기는 다음 단계로 간다
  function goToStage(next: TripInfoStage) {
    navigate("/trip-info", { state: { stage: next } });
  }

  function renderTimeField(field: TimeField, icon: ReactNode, label: string) {
    return (
      <TimeSpinnerField
        icon={icon}
        label={label}
        value={details[field]}
        open={openPicker === field}
        onToggle={() => togglePicker(field)}
        onClose={closePicker}
        onChange={(value) => setDetails((previous) => ({ ...previous, [field]: value }))}
      />
    );
  }

  function addVisitPlace(place: AutocompletePlace) {
    const selected = toSelectedPlace(place);
    if (!selected) {
      setVisitPlaceError(PLACE_LOAD_ERROR);
      return;
    }
    setVisitPlaceError(null);
    setDetails((previous) =>
      previous.visitPlaces.some((item) => item.place_id === selected.place_id)
        ? previous
        : { ...previous, visitPlaces: [...previous.visitPlaces, selected] }
    );
  }

  function removeVisitPlace(placeId: string) {
    setDetails((previous) => ({
      ...previous,
      visitPlaces: previous.visitPlaces.filter((item) => item.place_id !== placeId)
    }));
  }

  function selectHotel(place: AutocompletePlace) {
    const selected = toSelectedPlace(place);
    if (!selected) {
      setHotelError(PLACE_LOAD_ERROR);
      return;
    }
    setHotelError(null);
    updateDetails({ reservedHotel: selected });
  }

  // 고른 공항은 바로 칸에 들어간다. 같은 공항 체크가 켜져 있으면 반대쪽 칸에도 넣는다
  function pickAirport(target: AirportSelectionTarget, airport: AirportOption, syncBoth: boolean) {
    setDetails((previous) => ({
      ...previous,
      airports: syncBoth ? { arrival: airport, departure: airport } : { ...previous.airports, [target]: airport }
    }));
  }

  // 선택 안 함: 그 칸을 비운다. 같은 공항 체크가 켜져 있으면 반대쪽 칸도 비운다
  function clearAirport(target: AirportSelectionTarget, syncBoth: boolean) {
    setDetails((previous) => ({
      ...previous,
      airports: syncBoth ? { arrival: null, departure: null } : { ...previous.airports, [target]: null }
    }));
  }

  function renderAirportField(target: AirportSelectionTarget) {
    return (
      <AirportDropdownField
        label={AIRPORT_TARGET_LABELS[target]}
        value={details.airports[target]}
        open={openPicker === target}
        onToggle={() => togglePicker(target)}
        onClose={closePicker}
        airports={airportOptions}
        loading={isAirportLoading}
        errorMessage={airportLoadError}
        onReload={() => setAirportLoadAttempt((attempt) => attempt + 1)}
        recommendedTitle={`${destination} 여행 추천 공항`}
        syncLabel={AIRPORT_SYNC_LABELS[target]}
        syncByDefault={details.airports[target === "arrival" ? "departure" : "arrival"] === null}
        onPick={(airport, syncBoth) => pickAirport(target, airport, syncBoth)}
        onClear={(syncBoth) => clearAirport(target, syncBoth)}
      />
    );
  }

  const hasAnyAirport = details.airports.arrival !== null || details.airports.departure !== null;
  const hasBothAirports = details.airports.arrival !== null && details.airports.departure !== null;
  const pickingDeparture = details.entryDate !== "" && details.departureDate === "";
  const moveOnlyNotice = tripDaysCheck.status === "ready" ? describeMoveOnlyDays(tripDaysCheck.days) : null;

  // 생성 버튼 아래에 안내할 남은 항목. 날짜·시각은 다 넣지 않았을 때만 남은 항목이고, 넣은 것이 잘못됐으면 그 이유를 따로 보여 준다
  const missingItems = [
    tripDaysCheck.status === "idle" ? "입국·출국 날짜와 시각" : null,
    hasAnyAirport && !hasBothAirports ? (details.airports.arrival ? "출국 공항" : "입국 공항") : null,
    details.styleOption ? null : "여행 스타일",
    details.paceOption ? null : "여행 페이스"
  ].filter((item): item is string => item !== null);
  const canCreate = missingItems.length === 0 && tripDaysCheck.status === "ready" && !isSubmitting;
  // 남은 항목이 없으면 그 자리에 날짜를 확인하는 중이라는 말이나 마지막 1회라는 안내를 둔다
  let submitGuide: string | null = null;
  if (missingItems.length > 0) {
    submitGuide = `남은 항목: ${missingItems.join(", ")}`;
  } else if (tripDaysCheck.status === "checking") {
    submitGuide = "날짜와 시각을 확인하고 있어요.";
  } else if (tripDaysCheck.status === "ready") {
    submitGuide = lastCreditNotice(credits, "동선은");
  }
  const recheckTripDays = () => setTripDaysAttempt((attempt) => attempt + 1);

  // 지역 고르기의 [AI 추천 일정 만들기]: AI는 로그인해야 써서, 로그인하지 않았으면 입력 폼으로 넘어가기 전에 로그인 창을 띄운다.
  // 로그인하면 입력 폼으로 넘어가고, 창을 닫으면 그 자리에서 직접 일정을 고를 수 있다
  function startAiPlan() {
    if (auth.status !== "signedIn") {
      setLoginNext("details");
      return;
    }
    goToStage("details");
  }

  // 구글에 다녀왔으면 떠나기 전에 누른 것을 이어서 한다. 로그인하지 못했으면 로그인 창을 이유와 함께 다시 연다
  useEffect(() => {
    const outcome = auth.status === "loading" ? null : takeSignInOutcome("tripInfo");
    if (outcome?.status === "failed") {
      setLoginFailed(true);
      setLoginNext(outcome.next.action);
    } else if (outcome?.status === "signedIn" && outcome.next.action === "details") {
      goToStage("details");
    } else if (outcome?.status === "signedIn") {
      void createAiTrip();
    }
  }, [auth.status]);

  // 생성은 버튼으로만 한다. 자동완성 입력칸의 Enter가 폼 제출로 이어져 생성 요청이 나가지 않게 한다.
  // 입력하는 사이 로그아웃했으면 로그인 창을 띄우고, 로그인하고 돌아오면 입력한 그대로 만든다
  function handleCreate() {
    if (auth.status !== "signedIn") {
      setLoginNext("create");
      return;
    }
    void createAiTrip();
  }

  async function createAiTrip() {
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const { trip } = await createTrip(buildTripRequest(destination, details));
      leavingToTripRef.current = true;
      navigate(`/trips/${trip.id}`);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "여행을 만들지 못했어요.");
      setIsSubmitting(false);
    }
    // 받아들여졌으면 횟수가 줄었고, 다 써서 거절됐으면 0회를 따라가게 다시 받는다
    void refreshAiCredits();
  }

  // 직접 일정은 여행 정보 입력 없이 고른 지역으로 초안을 시작해 장소 페이지로 간다. 로그인하지 않아도 되고,
  // 처음 저장할 때 내 여행에 생긴다. 날짜·숙소·공항은 장소 페이지에서 정한다
  function startManualPlan() {
    startTripDraft(destination);
    navigate(`/trips/${DRAFT_TRIP_ID}/places`);
  }

  return (
    <main className="page-stack">
      <section className="panel form-panel single-panel trip-info-panel">
        <div className="panel-head trip-info-head">
          <div>
            <p className="section-label">Trip Brief</p>
            <h2>{stage === "details" ? "여행 기본 정보" : "여행지 선택"}</h2>
          </div>
          {stage === "details" ? (
            <div className="trip-info-head-destination">
              <div className="trip-destination-pill">
                <MapPin className="trip-info-head-pin" aria-hidden="true" />
                <p className="trip-destination-pill-text">{destination}</p>
              </div>
              <button type="button" className="trip-info-change-button" onClick={() => goToStage("prefecture")}>
                도도부현 다시 선택
              </button>
            </div>
          ) : null}
        </div>

        <form
          className={`trip-form ${stage === "details" ? "trip-form--details" : ""}`.trim()}
          onSubmit={(event) => event.preventDefault()}
        >
          <div className="trip-stepper" aria-label="여행 준비 단계">
            <div className="trip-stepper-track">
              {TRIP_INFO_STEPS.map((tripStep, index) => {
                const isCompleted = index < currentStepIndex;
                const isActive = index === currentStepIndex;
                return (
                  <Fragment key={tripStep.stage}>
                    <div
                      className={`trip-stepper-item ${isCompleted ? "is-completed" : ""} ${isActive ? "is-active" : ""}`.trim()}
                    >
                      <span className="trip-stepper-index">
                        {isCompleted ? <Check className="trip-stepper-check-icon" aria-hidden="true" /> : index + 1}
                      </span>
                      <span className="trip-stepper-label">{tripStep.label}</span>
                    </div>
                    {index < TRIP_INFO_STEPS.length - 1 ? (
                      <span
                        className={`trip-stepper-divider ${index < currentStepIndex ? "trip-stepper-divider--filled" : ""}`}
                        aria-hidden="true"
                      />
                    ) : null}
                  </Fragment>
                );
              })}
            </div>
            <p className="trip-stepper-progress">
              Step {currentStepIndex + 1} / {TRIP_INFO_STEPS.length}
            </p>
          </div>

          {stage === "destination" ? (
            <div className="trip-form-field trip-form-field--destination">
              <JapanDestinationPicker
                value={destination}
                onChange={onChangeDestination}
                mode="region"
                onProceedToPrefectureStep={() => goToStage("prefecture")}
              />
            </div>
          ) : null}

          {stage === "prefecture" ? (
            <div className="trip-form-field trip-form-field--destination">
              <JapanDestinationPicker
                value={destination}
                onChange={onChangeDestination}
                mode="prefecture"
                onBackToRegionStep={() => goToStage("destination")}
                onProceedToDetailsStep={startAiPlan}
                onStartManualPlan={startManualPlan}
                aiCreditsEmpty={creditsEmpty}
              />
            </div>
          ) : null}

          {stage === "details" ? (
            <>
              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <CalendarDays className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">여행 일정</p>
                </div>
                {/* 첫 줄은 기간과 입국·출국 시각. 달력은 줄 아래에 펼치고, 시각 창은 칸 아래에 겹쳐 띄운다 */}
                <div className="trip-schedule-row">
                  <DateRangeField
                    entryDate={details.entryDate}
                    departureDate={details.departureDate}
                    active={openPicker === "dates"}
                    onToggle={() => togglePicker("dates")}
                  />
                  {renderTimeField("entryTime", <PlaneLanding />, "입국")}
                  {renderTimeField("departureTime", <PlaneTakeoff />, "출국")}
                </div>
                {openPicker === "dates" ? (
                  <div className="date-range-panel">
                    <DateRangeCalendar
                      months={2}
                      maxDays={maxTripDays}
                      entryDate={details.entryDate}
                      departureDate={details.departureDate}
                      onChange={(entryDate, departureDate) => updateDetails({ entryDate, departureDate })}
                    />
                    <div className="date-range-panel-footer">
                      <p className="date-range-panel-message">{rangePickHint(pickingDeparture, maxTripDays)}</p>
                      <button
                        type="button"
                        className="trip-primary-button"
                        disabled={pickingDeparture}
                        onClick={closePicker}
                      >
                        완료
                      </button>
                    </div>
                  </div>
                ) : null}
                {moveOnlyNotice ? <p className="trip-move-only-notice">{moveOnlyNotice}</p> : null}
                <div className="trip-daily-row">
                  <span className="trip-daily-label">하루 활동</span>
                  {renderTimeField("dailyStartTime", <Clock />, "시작")}
                  <span className="trip-daily-tilde" aria-hidden="true">
                    ~
                  </span>
                  {renderTimeField("dailyEndTime", <Clock />, "끝")}
                </div>
                {tripDaysCheck.status === "error" ? (
                  <div className={`trip-days-status is-error ${tripDaysCheck.canRetry ? "has-reload" : ""}`.trim()}>
                    <span>{tripDaysCheck.message}</span>
                    {tripDaysCheck.canRetry ? (
                      <ReloadButton compact label="다시 확인하기" onClick={recheckTripDays} />
                    ) : null}
                  </div>
                ) : null}
                <p className="trip-info-section-help">
                  시각은 일본 현지 시각이에요. 입국일과 출국일은 공항 이동과 수속 시간을 빼고 일정을 짜요.
                </p>
              </section>

              {/* 원하는 장소와 숙소는 한 줄에 나란히 */}
              <div className="trip-info-pair">
                <section className="trip-info-section">
                  <div className="trip-info-section-head">
                    <span className="trip-info-section-icon" aria-hidden="true">
                      <Compass className="trip-info-section-icon-svg" />
                    </span>
                    <p className="trip-info-section-title">원하는 장소</p>
                    <span className="trip-info-section-optional">선택사항</span>
                  </div>
                  <PlaceAutocompleteInput
                    className="place-autocomplete-shell--trip"
                    locationBiasQuery={destination}
                    placeholder="가고 싶은 장소를 검색해서 고르세요"
                    onSelectPlace={addVisitPlace}
                  />
                  {visitPlaceError ? <p className="trip-days-status is-error">{visitPlaceError}</p> : null}
                  {details.visitPlaces.length > 0 ? (
                    <div className="trip-place-tags">
                      {details.visitPlaces.map((place) => (
                        <button
                          key={place.place_id}
                          type="button"
                          className="trip-place-tag"
                          onClick={() => removeVisitPlace(place.place_id)}
                          aria-label={`${place.place_name} 빼기`}
                        >
                          <span>{place.place_name}</span>
                          <X className="trip-place-tag-remove" aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  ) : null}
                  <p className="trip-info-section-help">여러 곳을 고를 수 있어요. 고른 장소를 누르면 빠져요.</p>
                </section>
  
                <section className="trip-info-section">
                  <div className="trip-info-section-head">
                    <span className="trip-info-section-icon" aria-hidden="true">
                      <Building2 className="trip-info-section-icon-svg" />
                    </span>
                    <p className="trip-info-section-title">숙소</p>
                    <span className="trip-info-section-optional">선택사항</span>
                  </div>
                  {details.reservedHotel ? (
                    <div className="trip-destination-row">
                      <div className="trip-destination-pill">
                        <p className="trip-destination-pill-text">{details.reservedHotel.place_name}</p>
                      </div>
                      <button
                        type="button"
                        className="trip-info-change-button"
                        onClick={() => updateDetails({ reservedHotel: null })}
                      >
                        다시 고르기
                      </button>
                    </div>
                  ) : (
                    <PlaceAutocompleteInput
                      className="place-autocomplete-shell--trip"
                      placeTypes={HOTEL_PLACE_TYPES}
                      locationBiasQuery={destination}
                      placeholder="예약한 숙소를 검색해서 고르세요"
                      onSelectPlace={selectHotel}
                    />
                  )}
                  {hotelError ? <p className="trip-days-status is-error">{hotelError}</p> : null}
                  <p className="trip-info-section-help">숙소를 고르지 않으면 일정에 맞는 숙박 지역의 호텔을 찾아요.</p>
                </section>
              </div>

              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <Plane className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">공항</p>
                  <span className="trip-info-section-optional">선택사항</span>
                </div>
                {/* 칸을 누르면 칸 아래에 공항 목록 창이 겹쳐 뜬다 */}
                <div className="trip-airport-row">
                  {renderAirportField("arrival")}
                  {renderAirportField("departure")}
                </div>
                <p className="trip-info-section-help">
                  고르지 않으면 여행 지역에 맞춰 AI가 정해요. 고를 때는 입국·출국 공항을 모두 골라 주세요.
                </p>
              </section>

              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <Sparkles className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">여행 스타일</p>
                </div>
                <div className="trip-option-grid trip-option-grid--style">
                  {STYLE_OPTIONS.map((style) => (
                    <button
                      key={style}
                      type="button"
                      className={`trip-option-card ${details.styleOption === style ? "active" : ""}`}
                      onClick={() => updateDetails({ styleOption: style })}
                    >
                      <strong>{style}</strong>
                      <span>{STYLE_OPTION_DESCRIPTIONS[style] ?? ""}</span>
                    </button>
                  ))}
                </div>
              </section>

              <section className="trip-info-section">
                <div className="trip-info-section-head">
                  <span className="trip-info-section-icon" aria-hidden="true">
                    <Gauge className="trip-info-section-icon-svg" />
                  </span>
                  <p className="trip-info-section-title">여행 페이스</p>
                </div>
                <div className="trip-option-grid trip-option-grid--pace">
                  {PACE_OPTIONS.map((pace) => (
                    <button
                      key={pace}
                      type="button"
                      className={`trip-option-card ${details.paceOption === pace ? "active" : ""}`}
                      onClick={() => updateDetails({ paceOption: pace })}
                    >
                      <strong>{pace}</strong>
                      <span>{PACE_OPTION_DESCRIPTIONS[pace] ?? ""}</span>
                    </button>
                  ))}
                </div>
              </section>

              <div className="trip-submit-panel">
                <button type="button" className="trip-submit-button" disabled={!canCreate || creditsEmpty} onClick={handleCreate}>
                  <Sparkles className="trip-submit-button-icon" aria-hidden="true" />
                  <span>{isSubmitting ? "여행을 만드는 중..." : "AI 추천 일정 만들기"}</span>
                  <ChevronRight className="trip-submit-button-arrow" aria-hidden="true" />
                </button>
                {/* 횟수를 다 썼으면 남은 항목·실패 문구 대신 안내 한 줄만 둔다(다 써서 거절된 문구와 겹치지 않게) */}
                {creditsEmpty ? (
                  <p className="trip-submit-guide">{AI_CREDITS_EMPTY_NOTICE}</p>
                ) : (
                  <>
                    {/* 날짜 칸 아래와 같은 이유. 맨 아래에서도 왜 만들 수 없는지 보이게 한다 */}
                    {tripDaysCheck.status === "error" ? (
                      <>
                        <p className="trip-submit-error">{tripDaysCheck.message}</p>
                        {tripDaysCheck.canRetry ? (
                          <ReloadButton compact label="다시 확인하기" onClick={recheckTripDays} />
                        ) : null}
                      </>
                    ) : null}
                    {submitGuide ? <p className="trip-submit-guide">{submitGuide}</p> : null}
                    {submitError ? <p className="trip-submit-error">{submitError}</p> : null}
                  </>
                )}
              </div>
            </>
          ) : null}
        </form>
      </section>
      {loginNext ? (
        <LoginDialog
          message="로그인하면 AI 추천 일정을 만들 수 있어요."
          next={{ kind: "tripInfo", action: loginNext }}
          failed={loginFailed}
          onClose={() => {
            setLoginNext(null);
            setLoginFailed(false);
          }}
        />
      ) : null}
    </main>
  );
}
