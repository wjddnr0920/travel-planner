import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";

import { listMyTrips } from "../../api";
import { useAuth } from "../../lib/auth";
import type { TripWithRun } from "../../types";
import TripCard, { TripCardSkeleton } from "../myTrips/TripCard";

// 메인에 보여 주는 최근 여행 수(한 줄)
const RECENT_TRIP_COUNT = 3;

// 마지막으로 보여 준 여행 수. 다른 화면에 다녀와 다시 불러오는 동안 그만큼 카드 자리를 잡아 둔다.
// 잡아 두지 않으면 뒤로 가기로 돌아왔을 때 아래의 식당 칸이 보던 자리에서 밀린다
let shownCount = 0;

// 메인 화면의 내 여행: 로그인한 계정에서 최근에 고친 여행 3개와 내 여행 페이지로 가는 링크.
// 로그인하지 않았거나 여행이 없으면 칸을 숨긴다. 불러오지 못해도 숨긴다(내 여행 페이지에서 이유를 보고 다시 불러온다)
export default function RecentTrips() {
  const auth = useAuth();
  const viewer = auth.status === "signedIn" ? auth.user.id : null;
  // 불러오는 중이면 null
  const [trips, setTrips] = useState<TripWithRun[] | null>(null);
  // 카드에서 여행을 지우면 늘려 다시 불러온다
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    // 로그아웃하거나 다른 계정으로 바뀌면 앞 계정의 여행을 바로 치운다
    setTrips(null);
    if (viewer === null) {
      return;
    }
    const controller = new AbortController();
    listMyTrips(0, RECENT_TRIP_COUNT, controller.signal).then(
      (list) => {
        shownCount = list.trips.length;
        setTrips(list.trips);
      },
      // 불러오지 못하면 칸을 숨긴다
      () => {
        if (!controller.signal.aborted) {
          setTrips([]);
        }
      }
    );
    return () => controller.abort();
  }, [viewer, loadAttempt]);

  if (viewer === null || (trips ? trips.length : shownCount) === 0) {
    return null;
  }

  return (
    <section className="main-trips" aria-labelledby="main-trips-title">
      <div className="main-trips-head">
        <div className="main-section-head">
          <p className="main-eyebrow">MY TRIPS</p>
          <h2 id="main-trips-title">내 여행</h2>
        </div>
        <Link className="main-map-link" to="/my-trips">
          내 여행 모두 보기
          <ArrowRight aria-hidden="true" />
        </Link>
      </div>
      <ul className="main-trip-list">
        {trips
          ? trips.map((item) => (
              <li key={`${item.trip.id}-${item.trip.revision}`}>
                <TripCard initial={item} onDeleted={() => setLoadAttempt((attempt) => attempt + 1)} />
              </li>
            ))
          : Array.from({ length: shownCount }, (_, index) => (
              <li key={index}>
                <TripCardSkeleton />
              </li>
            ))}
      </ul>
    </section>
  );
}
