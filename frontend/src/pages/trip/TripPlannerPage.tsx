import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, NavigationType, useLocation, useNavigate, useParams } from "react-router-dom";

import {
  ApiError,
  confirmTripStage,
  createManualTrip,
  getRestaurantRegionCounts,
  getTrip,
  getTripPhotos,
  getTripRun,
  listSavedRestaurants,
  retryTripRun,
  saveRestaurant,
  unsaveRestaurant
} from "../../api";
import AiCreditChip from "../../components/AiCreditChip";
import BrandLogo from "../../components/BrandLogo";
import LoginDialog from "../../components/auth/LoginDialog";
import { useLoginDialog } from "../../components/auth/useLoginDialog";
import { PhotoViewerProvider } from "../../components/PhotoViewer";
import { BrowseStrip, RunFailure, RunProgress, type BrowseRunState } from "../../components/trip/TripRunStatus";
import TripStageRail from "../../components/trip/TripStageRail";
import {
  aiCreditsEmpty,
  confirmUsesCredit,
  failedDaysNotice,
  failedDaysUseCredit,
  missedScheduleDays,
  refreshAiCredits,
  useAiCredits
} from "../../lib/aiCredits";
import { takeSignInOutcome, useAuth } from "../../lib/auth";
import { useLeaveConfirm } from "../../lib/leaveGuards";
import { usePageTitle } from "../../lib/pageTitle";
import { stopPhotoLookup, type TripPhotosLoad } from "../../lib/placePhotos";
import { PREFECTURE_BY_VALUE, PREFECTURE_ENGLISH_BY_CODE } from "../../lib/prefectures";
import {
  savedRestaurantList,
  savedStateFrom,
  withSavedDetails,
  withSavedId,
  type SavedState
} from "../../lib/savedRestaurants";
import {
  DRAFT_LOGIN_MESSAGES,
  DRAFT_TRIP_ID,
  draftTripView,
  finishTripDraft,
  readSavedDraftTripId,
  readTripDraft,
  saveTripDraft,
  type DraftContinuation,
  type TripDraft
} from "../../lib/tripDraft";
import { countTripDays, formatDays, formatMonthDay, formatTime, formatTripDate, formatTripLength } from "../../lib/tripFormat";
import { RUN_POLL_INTERVAL_MS, isRunActive, runDoingText } from "../../lib/tripRuns";
import { STAGES, STAGE_TEXT, canOpenStage, currentStagePage } from "../../lib/tripStages";
import type { RunStage, SavedRestaurant, TripDates, TripDocument, TripPlacesDocument, TripWithRun } from "../../types";
import ManualRoutePage from "./ManualRoutePage";
import PlaceReviewPage, { type AiDialogRequest, type PlaceDraftHandlers } from "./PlaceReviewPage";
import RestaurantBrowsePage from "./RestaurantBrowsePage";
import RouteReviewPage from "./RouteReviewPage";
import SchedulePage from "./SchedulePage";
import type { TripStagePageProps } from "./tripStagePage";

// 여행 ID(UUID) 모양
const TRIP_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LEAVE_MESSAGE = "저장하지 않은 편집이 있어요. 이 페이지를 떠나면 편집한 내용이 사라져요. 떠날까요?";
const SIGN_OUT_MESSAGE = "저장하지 않은 편집이 있어요. 로그아웃하면 편집한 내용이 사라져요. 로그아웃할까요?";
// 다른 탭에서 먼저 저장해 저장·확정이 거절됐을 때, 최신 여행을 다시 불러온 뒤 보여 주는 안내
const RELOADED_NOTICE = "다른 탭에서 바뀐 내용을 불러왔어요. 다시 눌러 주세요.";

// 여행을 불러오지 못한 이유: 로그인하지 않음(signedOut), 링크가 잘렸거나 없는 여행·남의 여행(notFound),
// 서버에 닿지 못했거나 서버 오류(failed, 다시 불러올 수 있다)
type LoadError = { kind: "signedOut" } | { kind: "notFound" } | { kind: "failed"; message: string };

// 여행 지역의 식당 목록 이름(DB의 영어 이름, 예: Tokyo). 서버는 도도부현 이름을 목록과 맞춰 보지 않아서 목록에 없으면 null이다
function restaurantRegionOf(prefecture: string): string | null {
  const option = PREFECTURE_BY_VALUE.get(prefecture);
  return option ? PREFECTURE_ENGLISH_BY_CODE[option.code] : null;
}

// 탭 제목에 넣을 여행 이름(예: "후쿠오카 12/18~12/20"). 날짜를 정하지 않은 직접 일정은 지역만 보여 준다
function tripTabName({ input }: TripDocument): string {
  if (input.entry_date === null) {
    return input.prefecture;
  }
  const entry = formatMonthDay(input.entry_date);
  const departure = formatMonthDay(input.departure_date);
  return `${input.prefecture} ${entry === departure ? entry : `${entry}~${departure}`}`;
}

// 탭 제목: 여행 이름과 지금 화면. 만드는 중이면 다른 탭을 보는 동안에도 알 수 있게 진행 상태를 맨 앞에 둔다.
// 여행을 불러오기 전이거나 불러오지 못했으면 없다
function tripTabTitle(data: TripWithRun | null, stage: string | undefined, browsing: boolean): string[] {
  if (data === null) {
    return [];
  }
  const { trip, run, status } = data;
  if (run && status === "running") {
    return [runDoingText(run), tripTabName(trip)];
  }
  const viewStage = STAGES.find((item) => item === stage) ?? currentStagePage(trip);
  return [tripTabName(trip), browsing ? "식당 둘러보기" : STAGE_TEXT[viewStage].name];
}

// 여행 단계 페이지(/trips/:tripId/:stage): 문서·실행 상태와 찜한 식당을 불러오고 진행 조회·저장·확정·다시 시도·찜을 맡는다.
// 레일과 사이드바 위쪽은 여기서 만들고, 사이드바 내용·확정 안내와 지도는 단계 페이지가 그린다.
// 주소에 ?browse=restaurants가 붙으면 여행 지역의 식당 둘러보기를 단계 페이지 위에 띄운다. 단계 페이지는 숨겨만 두어
// 고치던 내용·보던 위치·지도가 그대로 남고, 둘러보기를 닫으면 다시 보인다.
// 여행 자리가 new(/trips/new/places)면 직접 일정 초안(처음 저장하기 전, 이 탭에만 있음)의 장소 화면이다. 로그인하지 않아도 쓰고,
// 저장하는 동작([저장]·순서·AI·하트)을 누르면 로그인한 뒤 초안을 내 여행에 저장하고 그 동작을 이어서 한다.
// 이때 보던 화면은 그대로 두고 주소만 저장한 여행으로 바꾼다
export default function TripPlannerPage() {
  const { tripId: addressTripId = "", stage } = useParams();
  // 초안을 저장해 만든 여행 ID. 초안 주소에서는 이 여행을 연다(방금 저장해 주소를 바꾸기 전이거나, 뒤로 가기로 돌아왔을 때)
  const [savedDraftTripId, setSavedDraftTripId] = useState(readSavedDraftTripId);
  const tripId = addressTripId === DRAFT_TRIP_ID ? (savedDraftTripId ?? DRAFT_TRIP_ID) : addressTripId;
  const navigate = useNavigate();
  const location = useLocation();
  const auth = useAuth();
  const credits = useAiCredits();
  // 로그인한 계정이 바뀌면(로그인·로그아웃) 여행과 찜한 식당을 다시 불러온다. 토큰만 새로 받았을 때는 그대로다
  const viewer = auth.status === "signedIn" ? auth.user.id : auth.status;
  const { loginDialog, openLoginDialog } = useLoginDialog();
  const [data, setData] = useState<TripWithRun | null>(null);
  const [loadError, setLoadError] = useState<LoadError | null>(null);
  // [다시 불러오기]를 누를 때마다 늘려 여행과 찜한 식당을 다시 불러온다
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [pollError, setPollError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState(false);
  const stageViewRef = useRef<HTMLDivElement>(null);
  // 단계 페이지의 사이드바를 맨 위로 올릴 때마다 늘린다
  const [topRequestId, setTopRequestId] = useState(0);
  // 지도에 보여 줄 일차. 단계를 옮겨도 유지한다
  const [selectedDay, setSelectedDay] = useState(1);
  const [mapFitRequestId, setMapFitRequestId] = useState(0);
  // 장소·동선 페이지에 저장하지 않은 편집이 있는지. 레일·홈·새 여행 만들기로 떠날 때와 브라우저 뒤로·앞으로 가기에 확인한다
  const [hasUnsavedEdits, setHasUnsavedEdits] = useState(false);
  // 진행 조회가 끝났을 때 저장하지 않은 편집이 있는지 보려고 둔다(조회는 편집이 바뀌어도 이어 간다)
  const hasUnsavedEditsRef = useRef(hasUnsavedEdits);
  useEffect(() => {
    hasUnsavedEditsRef.current = hasUnsavedEdits;
  }, [hasUnsavedEdits]);
  // 장소 페이지에서 고치는 직접 일정에 장소가 하나도 없는지. 그동안 레일의 ② 동선을 흐리게 둔다
  const [placesEmpty, setPlacesEmpty] = useState(false);
  const [photos, setPhotos] = useState<TripPhotosLoad>({ status: "loading" });
  // 여행 지역에 식당이 있는지. 있어야 진행 카드에 식당 둘러보기 단추를 둔다(모르는 동안은 숨긴다)
  const [regionHasRestaurants, setRegionHasRestaurants] = useState(false);
  // 둘러보는 동안 성공으로 끝난 실행의 단계. 결과 페이지로 바로 옮기지 않고 둘러보기 맨 위 줄로 알린다
  const [finishedStage, setFinishedStage] = useState<RunStage | null>(null);
  // 이 여행에 찜한 식당. 불러오기 전이거나 불러오지 못했으면 null
  const [saved, setSaved] = useState<SavedState | null>(null);
  const [savedLoadError, setSavedLoadError] = useState<string | null>(null);
  // 찜한 식당만 다시 불러올 때마다 늘린다
  const [savedLoadAttempt, setSavedLoadAttempt] = useState(0);
  // 하트를 눌러 찜하거나 해제하지 못한 이유(식당 둘러보기에 보여 준다)
  const [savedToggleError, setSavedToggleError] = useState<string | null>(null);
  const savedIds = useMemo<ReadonlySet<string>>(() => new Set(saved?.ids ?? []), [saved]);
  const savedRestaurants = useMemo(() => (saved ? savedRestaurantList(saved) : null), [saved]);
  // 초안: 장소 화면에서 고친 것(이 탭에도 남긴다). 저장하는 동작을 누르면 이것으로 여행을 만든다
  const draftRef = useRef<TripDraft | null>(null);
  // 비회원이 초안에서 누른 저장하는 동작. 로그인 창을 띄우고, 구글에 다녀와 로그인하면 이어서 한다.
  // failed면 구글에 다녀왔지만 로그인하지 못해 다시 연 창이다
  const [draftLogin, setDraftLogin] = useState<{ action: DraftContinuation; failed: boolean } | null>(null);
  // 방금 저장한 초안: 만든 여행 ID와 누른 동작. 아래 효과들이 주소를 바꾸고 여행·찜을 다시 불러오지 않는 데 쓴 뒤 지운다
  const justSavedRef = useRef<{ tripId: string; next: DraftContinuation["kind"] } | null>(null);
  // 보고 있는 여행이 초안인지
  const isDraft = data?.trip.id === DRAFT_TRIP_ID;

  const region = data ? restaurantRegionOf(data.trip.input.prefecture) : null;
  const browsing = new URLSearchParams(location.search).get("browse") === "restaurants" && region !== null;
  usePageTitle(...tripTabTitle(data, stage, browsing));
  // 진행 조회가 끝났을 때 둘러보는 중인지 보려고 둔다(조회는 둘러보기를 열고 닫아도 이어 간다)
  const browsingRef = useRef(browsing);
  useEffect(() => {
    browsingRef.current = browsing;
    if (!browsing) {
      setFinishedStage(null);
    }
  }, [browsing]);

  // 브라우저 뒤로·앞으로 가기는 레일·홈 버튼처럼 묻는다. 버튼·링크는 누를 때 confirmLeave로 묻고,
  // 저장한 뒤 다음 단계 페이지로 옮기는 이동은 묻지 않아야 해서 여기서는 막지 않는다.
  // 식당 둘러보기를 열고 닫는 이동(같은 단계 페이지에서 주소의 ?browse만 바뀐다)은 편집이 그대로 남아 묻지 않는다
  useLeaveConfirm(
    ({ currentLocation, nextLocation, historyAction }) =>
      hasUnsavedEdits && historyAction === NavigationType.Pop && currentLocation.pathname !== nextLocation.pathname,
    LEAVE_MESSAGE
  );

  // 단계 페이지를 옮기면 앞 페이지에서 저장·확정하지 못한 이유는 지운다
  useEffect(() => {
    setActionError(null);
  }, [stage]);

  // 진행·실패 카드와 날짜 칸은 사이드바 맨 위에 있어, 아래로 내려 둔 채로는 보이지 않는다. 그린 뒤에 부드럽게 올린다.
  // 요청을 기다리는 사이 로그아웃했으면 단계 페이지가 없다
  useEffect(() => {
    if (topRequestId > 0) {
      stageViewRef.current?.querySelector(".plan-sidebar")!.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [topRequestId]);

  // 초안 주소에서 저장한 여행을 열었으면 주소도 그 여행으로 바꾼다. 방금 저장했으면 누른 동작을 이어서 한다:
  // ② 동선이면 순서 화면으로 옮기고, AI면 장소 화면이 AI 창을 열도록 표시한다. 그 밖에는 보던 화면(식당 둘러보기 포함) 그대로다
  useEffect(() => {
    if (addressTripId === tripId) {
      return;
    }
    const next = justSavedRef.current?.next;
    const aiRequest: AiDialogRequest = { openAiDialog: true };
    navigate(
      next === "routes" ? `/trips/${tripId}/routes` : { pathname: `/trips/${tripId}/places`, search: location.search },
      { replace: true, state: next === "ai" ? aiRequest : location.state }
    );
  }, [addressTripId, tripId, location, navigate]);

  // 초안 주소면 이 탭에 둔 초안을 그린다. 서버에 묻지 않고, 로그인하거나 로그아웃해도 다시 읽지 않는다.
  // 초안이 없으면(주소만 열었을 때) 새 여행 만들기로 간다
  useEffect(() => {
    if (tripId !== DRAFT_TRIP_ID) {
      return;
    }
    const draft = readTripDraft();
    if (draft === null) {
      navigate("/trip-info", { replace: true });
      return;
    }
    draftRef.current = draft;
    setLoadError(null);
    setData(draftTripView(draft.prefecture));
  }, [tripId, navigate]);

  // 링크의 여행 ID로 문서·최근 실행·화면 상태를 불러온다. 링크가 잘려 ID가 UUID 모양이 아니면 서버에 묻지 않고 없는 여행으로 알린다.
  // 로그인한 계정이 바뀌면 앞 계정으로 불러온 여행을 치우고 다시 불러온다(로그아웃하면 로그인 안내로 바뀐다).
  // 방금 저장한 초안이면 만든 여행을 이미 들고 있어 불러오지 않는다
  useEffect(() => {
    if (tripId === DRAFT_TRIP_ID || justSavedRef.current?.tripId === tripId) {
      return;
    }
    if (!TRIP_ID_PATTERN.test(tripId)) {
      setLoadError({ kind: "notFound" });
      return;
    }
    if (viewer === "loading") {
      return;
    }
    setData(null);
    if (viewer === "signedOut") {
      setLoadError({ kind: "signedOut" });
      return;
    }
    setLoadError(null);
    const controller = new AbortController();
    getTrip(tripId, controller.signal)
      .then(setData)
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        // 로그인이 끝났으면(401) 로그인 안내, 없는 여행·남의 여행이면(404) 잘린 링크처럼 알리고,
        // 그 밖(서버에 닿지 못함, 서버 오류)은 다시 불러올 수 있게 한다
        setLoadError(
          error instanceof ApiError && error.status === 401
            ? { kind: "signedOut" }
            : error instanceof ApiError && error.status === 404
              ? { kind: "notFound" }
              : { kind: "failed", message: error instanceof Error ? error.message : "여행 정보를 불러오지 못했어요." }
        );
      });
    return () => controller.abort();
  }, [tripId, loadAttempt, viewer]);

  // 카드 사진은 문서를 불러오거나 저장해 문서가 바뀔 때마다 다시 불러온다(새로 넣은 장소는 저장한 뒤 사진을 받는다).
  // 다시 불러오는 동안은 앞의 사진을 그대로 두고, 불러오지 못하면 사진 없이 보여 준다.
  // 초안(저장하기 전)의 장소 카드에는 사진을 보여 주지 않는다
  const loadedTripId = data?.trip.id;
  const revision = data?.trip.revision;
  useEffect(() => {
    if (loadedTripId === undefined || revision === undefined) {
      return;
    }
    if (loadedTripId === DRAFT_TRIP_ID) {
      setPhotos({ status: "loaded", photos: {} });
      return;
    }
    const controller = new AbortController();
    getTripPhotos(loadedTripId, controller.signal).then(
      (loaded) => setPhotos({ status: "loaded", photos: loaded.photos }),
      () => {
        if (!controller.signal.aborted) {
          setPhotos({ status: "failed" });
        }
      }
    );
    return () => controller.abort();
  }, [loadedTripId, revision]);

  // 찜한 식당은 여행 문서와 따로 불러온다(장소 페이지의 찜한 식당 칸, 식당 고르기 창, 식당 둘러보기가 함께 쓴다).
  // 로그인한 계정이 바뀌면 앞 계정으로 불러온 찜을 치우고 다시 불러온다.
  // 초안에는 찜한 식당이 없다(하트를 누르면 초안을 저장한 뒤 찜한다). 방금 저장한 초안이면 찜도 이미 들고 있다
  useEffect(() => {
    if (justSavedRef.current?.tripId === tripId) {
      justSavedRef.current = null;
      return;
    }
    setSaved(null);
    setSavedLoadError(null);
    if (tripId === DRAFT_TRIP_ID) {
      setSaved(savedStateFrom([]));
      return;
    }
    if (!TRIP_ID_PATTERN.test(tripId) || viewer === "loading" || viewer === "signedOut") {
      return;
    }
    const controller = new AbortController();
    listSavedRestaurants(tripId, controller.signal).then(
      ({ restaurants }) => setSaved(savedStateFrom(restaurants)),
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setSavedLoadError(error instanceof Error ? error.message : "찜한 식당을 불러오지 못했어요.");
        }
      }
    );
    return () => controller.abort();
  }, [tripId, loadAttempt, savedLoadAttempt, viewer]);

  // 초안의 장소 화면에서 고칠 때마다 이 탭에 남긴다(새로고침해도 남는다)
  const changeDraft = useCallback((places: TripPlacesDocument, dates: TripDates | null) => {
    draftRef.current = { ...draftRef.current!, places, dates };
    saveTripDraft(draftRef.current);
  }, []);

  // 식당이 없는 지역(도도부현별 곳 수에서 빠진다)이면 둘러보기 단추를 숨긴다. 곳 수를 불러오지 못해도 숨긴 채 둔다
  useEffect(() => {
    if (region === null) {
      return;
    }
    const controller = new AbortController();
    getRestaurantRegionCounts(controller.signal).then(
      (counts) => setRegionHasRestaurants(region in counts.prefecture_counts),
      () => undefined
    );
    return () => controller.abort();
  }, [region]);

  // 실행이 끝날 때까지 진행 상태를 주기적으로 조회한다.
  // 끝나면 문서를 다시 불러오고, 성공했으면 문서의 지금 단계 페이지로 옮긴다(예: 장소 확정 → 동선 페이지).
  // 식당을 둘러보는 중이면 보던 목록을 그대로 두고 둘러보기 맨 위 줄로 알린다.
  // 저장하지 않은 편집이 있으면(다른 탭에서 시작한 실행, 고친 채 다시 시도한 실행) 편집이 사라지지 않게 옮기지 않는다
  // 직접 일정은 AI로 동선을 만들기 전에는 실행 기록이 없다
  const runId = data?.run?.id;
  const runActive = data?.run ? isRunActive(data.run) : false;
  useEffect(() => {
    if (!runId || !runActive) {
      return;
    }

    const controller = new AbortController();
    let timer = 0;

    const scheduleNextPoll = () => {
      timer = window.setTimeout(async () => {
        try {
          const latest = await getTripRun(tripId, runId, controller.signal);
          setPollError(null);

          if (isRunActive(latest)) {
            setData((current) => (current ? { ...current, run: latest } : current));
            scheduleNextPoll();
            return;
          }
          // 실패로 끝났으면 서버가 쓴 횟수를 돌려주거나 무료 횟수가 줄어 다시 받는다
          if (latest.status === "failed") {
            void refreshAiCredits();
          }

          const loaded = await getTrip(tripId, controller.signal);
          setData(loaded);
          // 실행 중이라 저장·확정하지 못했다는 이유는 실행이 끝나면 지운다
          setActionError(null);
          if (latest.status === "failed") {
            scrollToTop();
          }
          const stagePath = `/trips/${tripId}/${currentStagePage(loaded.trip)}`;
          if (latest.status === "succeeded") {
            if (browsingRef.current) {
              setFinishedStage(latest.stage);
            } else if (window.location.pathname !== stagePath && !hasUnsavedEditsRef.current) {
              navigate(stagePath);
            }
          }
        } catch {
          if (controller.signal.aborted) {
            return;
          }
          // 잠깐 연결이 끊겨도 다음 주기에 다시 조회한다
          setPollError("진행 상태를 불러오지 못했어요. 잠시 후 다시 확인할게요.");
          scheduleNextPoll();
        }
      }, RUN_POLL_INTERVAL_MS);
    };

    scheduleNextPoll();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [tripId, runId, runActive, navigate]);

  // 사이드바를 맨 위로 올린다(실행을 시작했을 때, 실패로 끝났을 때, AI 창에서 날짜 칸을 열 때)
  function scrollToTop() {
    setTopRequestId((current) => current + 1);
  }

  // 고치던 내용과 다른 탭의 저장이 부딪히면 단계 페이지가 확정 막대로 알리므로, 다시 불러왔다는 안내는 지운다
  const dropReloadedNotice = useCallback(
    () => setActionError((current) => (current === RELOADED_NOTICE ? null : current)),
    []
  );

  // 저장·확정·다시 시도 요청. 받아들이면 새 문서·실행을 보여 주고 돌려준다. 실행을 시작했으면 맨 위로 올려 진행 카드를 보여 준다.
  // 거절되면(다른 곳에서 문서가 바뀌었거나 실행 중) 이유를 보여 주고 최신 상태를 다시 불러온 뒤 null을 돌려준다
  async function runAction(request: () => Promise<TripWithRun>): Promise<TripWithRun | null> {
    const requestedRevision = data?.trip.revision;
    setActionPending(true);
    setActionError(null);
    try {
      const result = await request();
      setData(result);
      // 실행을 시작했으면 AI 플래닝 횟수가 줄었을 수 있어 다시 받는다
      if (result.status === "running") {
        scrollToTop();
        void refreshAiCredits();
      }
      // 바뀐 날이 없어 실행 없이 다음 단계로 넘어갔으면 그 단계 페이지로 옮긴다. 실행을 시작했으면 끝날 때 옮긴다.
      // 문서 단계가 보고 있는 페이지보다 앞이면 옮기지 않는다(직접 일정은 동선 페이지에서 저장해도 문서 단계가 장소다)
      const stagePage = currentStagePage(result.trip);
      if (result.status !== "running" && STAGES.indexOf(stagePage) > STAGES.indexOf(stage as RunStage)) {
        navigate(`/trips/${tripId}/${stagePage}`);
      }
      return result;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "요청을 처리하지 못했어요.";
      // 겹친 요청(409)은 다시 불러온 여행을 보고 알린다
      const overlapped = error instanceof ApiError && error.status === 409;
      if (!overlapped) {
        setActionError(message);
      }
      // 횟수를 다 써 거절됐으면(429) 칩과 버튼이 0회를 따라가게 다시 받는다
      if (error instanceof ApiError && error.status === 429) {
        void refreshAiCredits();
      }
      // 문서가 그대로거나(실행 중 등) 다른 탭에서 실행을 시작했으면 서버가 알린 이유를, 문서만 바뀌었으면 다시 누르라고 알린다.
      // 다시 불러오기까지 실패하면 위의 이유만 남긴다
      getTrip(tripId).then(
        (loaded) => {
          setData(loaded);
          if (overlapped) {
            const changed = loaded.trip.revision !== requestedRevision && loaded.status !== "running";
            setActionError(changed ? RELOADED_NOTICE : message);
          }
        },
        () => {
          if (overlapped) {
            setActionError(message);
          }
        }
      );
      return null;
    } finally {
      setActionPending(false);
    }
  }

  // 일차를 고르면 지도를 그날 장소에 맞춘다. fitMap이 false면 날만 바꾸고 지도는 그대로 둔다
  function selectDay(day: number, fitMap = true) {
    setSelectedDay(day);
    if (fitMap) {
      setMapFitRequestId((current) => current + 1);
    }
  }

  // 저장하지 않은 편집이 있으면 떠날지 묻는다. 떠나도 되면 true
  function confirmLeave(): boolean {
    return !hasUnsavedEdits || window.confirm(LEAVE_MESSAGE);
  }

  // 로그아웃하면 여행을 치우고 로그인 안내로 바뀌어 편집이 사라지므로 묻는다. 초안은 로그아웃해도 이 탭에 남아 묻지 않는다
  function confirmSignOut(): boolean {
    return isDraft || !hasUnsavedEdits || window.confirm(SIGN_OUT_MESSAGE);
  }

  // 지금 단계 페이지 주소에 붙여 식당 둘러보기를 연다. 닫을 때 브라우저 뒤로 가기로 돌아가도록 표시해 둔다
  function openBrowse() {
    navigate({ search: "?browse=restaurants" }, { state: { browseFromTrip: true } });
  }

  // 하트를 누르면 바로 바꿔 보여 주고 서버에 저장한다. 서버가 준 식당 정보로 찜한 식당 칸을 채우고,
  // 저장하지 못하면 되돌리고 이유를 보여 준다. 저장했는지를 돌려준다(찜한 식당 칸의 알림을 닫을 때 쓴다)
  function toggleSaved(restaurantId: string): Promise<boolean> {
    const wasSaved = saved!.ids.includes(restaurantId);
    setSavedToggleError(null);
    setSaved((current) => withSavedId(current!, restaurantId, !wasSaved));
    return (wasSaved ? unsaveRestaurant : saveRestaurant)(tripId, restaurantId).then(
      ({ restaurants }) => {
        setSaved((current) => withSavedDetails(current!, restaurants));
        return true;
      },
      (error: unknown) => {
        setSaved((current) => withSavedId(current!, restaurantId, wasSaved));
        setSavedToggleError(error instanceof Error ? error.message : "찜을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
        return false;
      }
    );
  }

  // 초안을 내 여행에 저장하고(여행을 한 번 만든다) 누른 동작을 이어서 한다. 만든 여행을 이 화면에 바로 넣고 주소만 바꾸어(위의 효과)
  // 보던 화면이 그대로 남는다. 하트는 저장한 여행에서처럼 누르면 바로 채운다.
  // 저장하지 못하면 초안을 그대로 두고 이유를 보여 준다(하트는 되돌리고 둘러보기에, 나머지는 확정 막대 아래에)
  async function saveDraft(next: DraftContinuation) {
    setActionPending(true);
    setActionError(null);
    setSavedToggleError(null);
    if (next.kind === "heart") {
      setSaved((current) => withSavedId(current!, next.restaurantId, true));
    }
    try {
      const created = await createManualTrip(draftRef.current!);
      finishTripDraft(created.trip.id);
      let restaurants: SavedRestaurant[] = [];
      if (next.kind === "heart") {
        try {
          ({ restaurants } = await saveRestaurant(created.trip.id, next.restaurantId));
        } catch (error: unknown) {
          // 찜하지 못해도 여행은 저장했으니, 둘러보기에서 다시 누를 수 있게 이유만 보여 준다
          setSavedToggleError(error instanceof Error ? error.message : "찜을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.");
        }
      }
      justSavedRef.current = { tripId: created.trip.id, next: next.kind };
      setSavedDraftTripId(created.trip.id);
      setData(created);
      setSaved(savedStateFrom(restaurants));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "일정을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.";
      if (next.kind === "heart") {
        setSaved((current) => withSavedId(current!, next.restaurantId, false));
        setSavedToggleError(message);
      } else {
        setActionError(message);
      }
    } finally {
      setActionPending(false);
    }
  }

  // 초안에서 구글에 다녀왔으면 떠나기 전에 누른 동작을 이어서 한다. 초안과 찜한 식당 칸(비어 있다)을 다 그린 뒤에 한다
  const draftReady = isDraft && saved !== null;
  useEffect(() => {
    const outcome = draftReady && auth.status !== "loading" ? takeSignInOutcome("draft") : null;
    if (outcome?.status === "signedIn") {
      void saveDraft(outcome.next.action);
    } else if (outcome?.status === "failed") {
      setDraftLogin({ action: outcome.next.action, failed: true });
    }
  }, [draftReady, auth.status]);

  // 초안에서 저장하는 동작을 누르면, 로그인했으면 바로 저장하고 이어서 하고 아니면 그 동작의 안내로 로그인 창을 띄운다.
  // 저장하는 동안 또 누르면(② 동선, 하트) 여행이 하나 더 생기므로 무시한다
  function requestDraftSave(next: DraftContinuation) {
    if (actionPending) {
      return;
    }
    if (auth.status === "signedIn") {
      void saveDraft(next);
    } else {
      setDraftLogin({ action: next, failed: false });
    }
  }

  // 둘러보기를 닫고 연 단계 페이지로 돌아간다. 주소로 바로 들어왔으면 뒤로 가지 않고 주소에서 둘러보기만 뗀다
  function closeBrowse() {
    if ((location.state as { browseFromTrip?: boolean } | null)?.browseFromTrip) {
      navigate(-1);
    } else {
      navigate(location.pathname, { replace: true });
    }
  }

  // 실패 화면의 [다시 불러오기]: 불러오는 중으로 돌아가 같은 여행과 찜한 식당을 다시 불러온다
  function reload() {
    setLoadError(null);
    setSavedLoadError(null);
    setLoadAttempt((attempt) => attempt + 1);
  }

  // 여행을 불러오지 못한 화면. 위쪽 메뉴가 없어서 단추로 내 여행이나 새 여행 만들기로 간다.
  // 로그인하지 않았으면 로그인 안내를 보여 주고, 로그인하면 그 자리에서 여행을 다시 불러온다.
  // 없는 여행은 다시 불러와도 같아서 [다시 불러오기]를 두지 않는다
  if (loadError?.kind === "signedOut") {
    return (
      <main className="trip-planner-message">
        <section className="panel trip-page-panel">
          <p className="trip-message-title">로그인하면 볼 수 있어요.</p>
          <div className="trip-retry-actions">
            <button type="button" className="trip-primary-button" onClick={openLoginDialog}>
              로그인
            </button>
            <button type="button" className="trip-secondary-button" onClick={() => navigate("/trip-info")}>
              새 여행 만들기
            </button>
          </div>
        </section>
        {loginDialog}
      </main>
    );
  }

  if (loadError) {
    const goToMyTrips = () => navigate("/my-trips");
    return (
      <main className="trip-planner-message">
        <section className="panel trip-page-panel">
          <p className="trip-failure-title">{loadError.kind === "notFound" ? "여행을 찾을 수 없어요." : loadError.message}</p>
          <div className="trip-retry-actions">
            {loadError.kind === "notFound" ? (
              <>
                <button type="button" className="trip-primary-button" onClick={goToMyTrips}>
                  내 여행
                </button>
                <button type="button" className="trip-secondary-button" onClick={() => navigate("/trip-info")}>
                  새 여행 만들기
                </button>
              </>
            ) : (
              <>
                <button type="button" className="trip-primary-button" onClick={reload}>
                  다시 불러오기
                </button>
                <button type="button" className="trip-secondary-button" onClick={goToMyTrips}>
                  내 여행
                </button>
              </>
            )}
          </div>
        </section>
      </main>
    );
  }

  // 주소의 여행을 불러오는 동안 기다린다
  if (!data) {
    return (
      <main className="trip-planner-message">
        <section className="panel trip-page-panel">
          <p className="trip-progress-help">여행을 불러오고 있어요...</p>
        </section>
      </main>
    );
  }

  const { trip, run, status } = data;
  const currentPage = currentStagePage(trip);
  const viewStage = STAGES.find((item) => item === stage);

  // 단계가 없거나 아직 열 수 없는 단계 주소는 문서의 지금 단계 페이지로 옮긴다. 초안은 장소 화면만 연다
  if (!viewStage || !canOpenStage(trip, viewStage) || (isDraft && viewStage !== "places")) {
    return <Navigate to={`/trips/${tripId}/${currentPage}`} replace />;
  }

  // 실행 중이거나 실패한 실행이 있으면 실패한 날 다시 만들기를 숨긴다(실패는 다시 시도로 처리)
  const idle = status === "review" || status === "done";
  // 동선이 실패한 날은 동선·시간표 페이지에서, 시간표가 실패한 날은 시간표 페이지에서 다시 만든다.
  // 문서 단계가 그 단계 앞으로 돌아갔으면(앞 단계를 고쳤거나 다시 만든 뒤) 숨긴다.
  // 그때는 앞 단계의 확정 버튼이 바뀐 날과 실패한 날을 함께 다시 만든다
  const failedRouteDays = trip.routes?.failed_route_days.map((item) => item.day) ?? [];
  const failedScheduleDays = trip.schedule?.failed_schedule_days.map((item) => item.day) ?? [];
  const routeFailures = viewStage !== "places" && trip.stage !== "places" ? failedRouteDays : [];
  const scheduleFailures = viewStage === "schedule" && trip.stage === "schedule" ? failedScheduleDays : [];
  // 오늘 무료 횟수를 다 쓰면 실패한 날을 다시 만들 때도 횟수를 쓴다. 남은 횟수까지 없으면 버튼을 흐리게 둔다
  const failedDaysLocked = aiCreditsEmpty(credits) && failedDaysUseCredit(credits);

  const confirm = (confirmedStage: "places" | "routes", days: number[] | null = null) =>
    runAction(() => confirmTripStage(tripId, confirmedStage, trip.revision, days));

  // 제목과 기간은 로고·버튼 아래 줄을 혼자 쓴다. 옆에 두면 AI 횟수 칩이 있을 때 자리가 모자라 줄이 꺾인다
  const headTop = (
    <div className="plan-sidebar-head">
      <div className="plan-sidebar-head-row">
        <Link
          to="/"
          className="plan-sidebar-brand"
          onClick={(event) => {
            if (!confirmLeave()) {
              event.preventDefault();
            }
          }}
        >
          <BrandLogo />
        </Link>
        <div className="plan-sidebar-head-actions">
          <AiCreditChip />
          <button
            type="button"
            className="trip-secondary-button"
            onClick={() => {
              if (confirmLeave()) {
                navigate("/trip-info");
              }
            }}
          >
            새 여행 만들기
          </button>
        </div>
      </div>
      {/* 직접 일정의 날짜는 장소 페이지에서 정하고 고치므로 거기서 보여 준다 */}
      {trip.mode === "manual" ? (
        <h2 className="trip-planner-title">
          {trip.input.prefecture}
          <span className="trip-badge">직접 만든 일정</span>
        </h2>
      ) : (
        <>
          <h2 className="trip-planner-title">
            {trip.input.prefecture} {formatTripLength(countTripDays(trip.input.entry_date, trip.input.departure_date))}
          </h2>
          <p className="trip-planner-period">
            {formatTripDate(trip.input.entry_date)} {formatTime(trip.input.entry_time)} 입국 ~{" "}
            {formatTripDate(trip.input.departure_date)} {formatTime(trip.input.departure_time)} 출국
          </p>
        </>
      )}
    </div>
  );

  const head = (
    <>
      {headTop}

      <div className="trip-planner-status">
        {/* 실행 중·실패 상태는 실행 기록이 있을 때만 생긴다 */}
        {run && status === "running" ? (
          <RunProgress
            run={run}
            pollError={pollError}
            browse={regionHasRestaurants ? { prefecture: trip.input.prefecture, onOpen: openBrowse } : undefined}
          />
        ) : null}
        {run && status === "failed" ? (
          <RunFailure
            run={run}
            pending={actionPending}
            // 실패한 날만 다시 만들던 실행은 오늘 무료 횟수부터 쓰고, 동선이 실패해 빠졌던 날의 시간표는 횟수를 쓰지 않는다.
            // 장소 계획은 날짜를 고르지 않아 늘 횟수를 쓴다
            retryLocked={
              aiCreditsEmpty(credits) &&
              (run.stage === "schedule"
                ? confirmUsesCredit(credits, false, run.days, failedScheduleDays, missedScheduleDays(trip))
                : confirmUsesCredit(credits, false, run.days, failedRouteDays))
            }
            onRetry={() => runAction(() => retryTripRun(tripId, run.id, trip.revision))}
          />
        ) : null}

        {idle && (routeFailures.length > 0 || scheduleFailures.length > 0) ? (
          <section className="trip-retry-days">
            <p>{failedDaysNotice(credits)}</p>
            <div className="trip-retry-actions">
              {routeFailures.length > 0 ? (
                <button
                  type="button"
                  className={`trip-secondary-button ${failedDaysLocked ? "is-locked" : ""}`.trim()}
                  disabled={actionPending || failedDaysLocked}
                  onClick={() => confirm("places", routeFailures)}
                >
                  {formatDays(routeFailures)} 동선 다시 만들기
                </button>
              ) : null}
              {scheduleFailures.length > 0 ? (
                <button
                  type="button"
                  className={`trip-secondary-button ${failedDaysLocked ? "is-locked" : ""}`.trim()}
                  disabled={actionPending || failedDaysLocked}
                  onClick={() => confirm("routes", scheduleFailures)}
                >
                  {formatDays(scheduleFailures)} 시간표 다시 만들기
                </button>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>
    </>
  );

  const rail = (
    <TripStageRail
      trip={trip}
      viewStage={viewStage}
      confirmLeave={confirmLeave}
      confirmSignOut={confirmSignOut}
      onDraftRoutes={isDraft ? () => requestDraftSave({ kind: "routes" }) : undefined}
      routesLocked={trip.mode === "manual" && trip.routes === null && viewStage === "places" && placesEmpty}
    />
  );

  // 찜한 식당을 불러오지 못했으면 장소 페이지의 찜한 식당 칸과 식당 둘러보기에서 다시 불러온다
  const reloadSaved =
    savedLoadError !== null ? () => setSavedLoadAttempt((attempt) => attempt + 1) : undefined;

  const pageProps: TripStagePageProps = {
    data,
    selectedDay,
    onSelectDay: selectDay,
    mapFitRequestId,
    rail,
    head,
    actionPending,
    actionError,
    runAction,
    photoFor: stopPhotoLookup(photos),
    savedRestaurants,
    savedError: savedLoadError ?? savedToggleError,
    onReloadSaved: reloadSaved,
    savedIds,
    onToggleSaved: toggleSaved,
    onOpenBrowse: regionHasRestaurants ? openBrowse : undefined
  };

  // 초안의 장소 화면이 하는 일. 처음 그릴 편집본은 이 탭에 둔 초안이다
  const placeDraft: PlaceDraftHandlers | undefined = isDraft
    ? { places: draftRef.current!.places, dates: draftRef.current!.dates, onChange: changeDraft, onSave: requestDraftSave }
    : undefined;

  // 위의 주소 확인을 거치면 동선·시간표 페이지는 그 단계 결과가 있다(지금 단계여도 결과를 저장한 뒤에 그 단계가 된다).
  // 직접 일정만 동선 결과 없이 동선 페이지를 열어, 장소 문서의 순서를 직접 정한다(직접 일정은 장소 문서가 늘 있다)
  let page: ReactNode;
  if (viewStage === "places") {
    page = (
      <PlaceReviewPage
        {...pageProps}
        places={trip.places}
        onDirtyChange={setHasUnsavedEdits}
        onEditConflict={dropReloadedNotice}
        onScrollToTop={scrollToTop}
        tripDraft={placeDraft}
        onEmptyChange={setPlacesEmpty}
      />
    );
  } else if (viewStage === "routes") {
    page = trip.routes ? (
      <RouteReviewPage
        {...pageProps}
        routes={trip.routes}
        onDirtyChange={setHasUnsavedEdits}
        onEditConflict={dropReloadedNotice}
      />
    ) : (
      <ManualRoutePage
        {...pageProps}
        places={trip.places!}
        onDirtyChange={setHasUnsavedEdits}
        onEditConflict={dropReloadedNotice}
      />
    );
  } else {
    page = <SchedulePage {...pageProps} routes={trip.routes!} schedule={trip.schedule!} />;
  }

  let browsePage: ReactNode = null;
  if (browsing) {
    // 둘러보기 맨 위 줄: 실행 중이면 진행 상태, 둘러보는 동안 끝났으면 결과 보기, 실패한 실행이 있으면 내 일정 보기
    const browseState: BrowseRunState =
      run && status === "running"
        ? { kind: "running", run }
        : finishedStage
          ? { kind: "done", stage: finishedStage }
          : run && status === "failed"
            ? { kind: "failed", stage: run.stage }
            : { kind: "idle", page: viewStage };
    // 결과 보기: 문서의 지금 단계 페이지로 옮긴다(저장하지 않은 편집이 있으면 묻는다).
    // 둘러보기를 연 페이지가 그 페이지면 둘러보기만 닫는다
    const resultPath = `/trips/${tripId}/${currentPage}`;
    const viewResult = () => {
      if (location.pathname === resultPath) {
        closeBrowse();
      } else if (confirmLeave()) {
        navigate(resultPath, { replace: true });
      }
    };
    browsePage = (
      <div className="trip-browse-view">
        <RestaurantBrowsePage
          rail={rail}
          headTop={headTop}
          strip={<BrowseStrip state={browseState} onBack={closeBrowse} onView={viewResult} />}
          prefecture={trip.input.prefecture}
          region={region!}
          savedIds={saved ? savedIds : null}
          savedError={savedLoadError ?? savedToggleError}
          onReloadSaved={reloadSaved}
          onToggleSaved={isDraft ? (restaurantId) => requestDraftSave({ kind: "heart", restaurantId }) : toggleSaved}
        />
      </div>
    );
  }

  // 카드 사진을 누르면 크게 보기 창을 연다. 둘러보는 동안 단계 페이지는 숨겨만 둔다(크기를 그대로 둬 지도가 제자리에 남는다)
  return (
    <PhotoViewerProvider>
      <div ref={stageViewRef} className={`trip-stage-view ${browsing ? "is-behind" : ""}`.trim()}>
        {page}
      </div>
      {browsePage}
      {draftLogin ? (
        <LoginDialog
          message={DRAFT_LOGIN_MESSAGES[draftLogin.action.kind]}
          next={{ kind: "draft", action: draftLogin.action }}
          failed={draftLogin.failed}
          onClose={() => setDraftLogin(null)}
        />
      ) : null}
    </PhotoViewerProvider>
  );
}
