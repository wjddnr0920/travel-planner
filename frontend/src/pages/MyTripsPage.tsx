import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

import { listMyTrips } from "../api";
import { useLoginDialog } from "../components/auth/useLoginDialog";
import MainFooter from "../components/main/MainFooter";
import TripCard, { TripCardSkeleton } from "../components/myTrips/TripCard";
import TripPagination, { myTripsPath } from "../components/myTrips/TripPagination";
import { useAuth } from "../lib/auth";
import { usePageTitle } from "../lib/pageTitle";
import type { MyTrips } from "../types";

// 내 여행 한 쪽의 여행 수
const PAGE_SIZE = 6;

type ListLoad = { status: "loading" } | { status: "loaded"; list: MyTrips } | { status: "failed"; message: string };

// 주소의 쪽 번호. 숫자가 아니거나 1보다 작으면 첫 쪽이다
function pageFrom(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

// 내 여행(/my-trips): 로그인한 계정의 여행을 최근에 고친 순으로 6개씩 쪽 번호로 넘겨 보여 준다.
// 로그인하지 않았으면 로그인 안내, 여행이 없으면 새 여행 만들기 안내를 보여 준다
export default function MyTripsPage() {
  usePageTitle("내 여행");
  const auth = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const page = pageFrom(searchParams.get("page"));
  const [load, setLoad] = useState<ListLoad>({ status: "loading" });
  // 여행을 지우거나 [다시 불러오기]를 누를 때마다 늘려 지금 쪽을 다시 불러온다
  const [loadAttempt, setLoadAttempt] = useState(0);
  const { loginDialog, openLoginDialog } = useLoginDialog();
  // 로그인한 계정이 바뀌면(로그인·로그아웃) 다시 불러온다. 토큰만 새로 받았을 때는 그대로다
  const viewer = auth.status === "signedIn" ? auth.user.id : auth.status;

  // 쪽을 넘기면 목록 맨 위부터 보여 준다
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [page]);

  useEffect(() => {
    if (viewer === "loading" || viewer === "signedOut") {
      return;
    }
    const controller = new AbortController();
    setLoad({ status: "loading" });
    listMyTrips((page - 1) * PAGE_SIZE, PAGE_SIZE, controller.signal).then(
      (list) => setLoad({ status: "loaded", list }),
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setLoad({ status: "failed", message: error instanceof Error ? error.message : "내 여행을 불러오지 못했어요." });
        }
      }
    );
    return () => controller.abort();
  }, [viewer, page, loadAttempt]);

  // 마지막 쪽의 여행을 모두 지웠거나 주소의 쪽이 끝을 넘으면 마지막 쪽으로 옮긴다
  const pageCount = load.status === "loaded" ? Math.ceil(load.list.total / PAGE_SIZE) : 0;
  useEffect(() => {
    if (load.status === "loaded" && load.list.trips.length === 0 && pageCount > 0) {
      navigate(myTripsPath(pageCount), { replace: true });
    }
  }, [load, pageCount, navigate]);

  const reload = () => setLoadAttempt((attempt) => attempt + 1);

  function renderContent() {
    if (viewer === "signedOut") {
      return (
        <div className="my-trips-message">
          <section className="panel trip-page-panel">
            <p className="trip-message-title">로그인하면 볼 수 있어요.</p>
            <div className="trip-retry-actions">
              <button type="button" className="trip-primary-button" onClick={openLoginDialog}>
                로그인
              </button>
            </div>
          </section>
          {loginDialog}
        </div>
      );
    }

    if (viewer === "loading" || load.status === "loading") {
      return (
        <ul className="main-trip-list">
          {Array.from({ length: 3 }, (_, index) => (
            <li key={index}>
              <TripCardSkeleton />
            </li>
          ))}
        </ul>
      );
    }

    if (load.status === "failed") {
      return (
        <div className="my-trips-message">
          <section className="panel trip-page-panel">
            <p className="trip-failure-title">{load.message}</p>
            <div className="trip-retry-actions">
              <button type="button" className="trip-primary-button" onClick={reload}>
                다시 불러오기
              </button>
            </div>
          </section>
        </div>
      );
    }

    if (load.list.total === 0) {
      return (
        <div className="my-trips-message">
          <section className="panel trip-page-panel">
            <p className="trip-message-title">아직 만든 여행이 없어요.</p>
            <div className="trip-retry-actions">
              <button
                type="button"
                className="trip-primary-button"
                onClick={() => navigate("/trip-info", { state: { stage: "destination" } })}
              >
                새 여행 만들기
              </button>
            </div>
          </section>
        </div>
      );
    }

    return (
      <>
        <ul className="main-trip-list">
          {load.list.trips.map((item) => (
            <li key={`${item.trip.id}-${item.trip.revision}`}>
              <TripCard initial={item} onDeleted={reload} />
            </li>
          ))}
        </ul>
        {pageCount > 1 ? <TripPagination page={page} pageCount={pageCount} /> : null}
      </>
    );
  }

  return (
    <>
      <main className="main-page my-trips">
        <section className="main-trips" aria-labelledby="my-trips-title">
          <div className="main-section-head">
            <p className="main-eyebrow">MY TRIPS</p>
            <h1 id="my-trips-title">내 여행</h1>
          </div>
          {renderContent()}
        </section>
      </main>
      <MainFooter />
    </>
  );
}
