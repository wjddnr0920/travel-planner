import { countTripDays, formatTripDate, tripDayDate } from "../../lib/tripFormat";
import type { TripDocument, TripPlacesResult } from "../../types";

interface TripPlacesSummaryProps {
  trip: TripDocument;
  places: TripPlacesResult;
}

// ① 장소: 일차별 도시·관광지와 숙소·공항(읽기 전용)
export default function TripPlacesSummary({ trip, places }: TripPlacesSummaryProps) {
  const dayCount = countTripDays(trip.input.entry_date, trip.input.departure_date);
  const days = Array.from({ length: dayCount }, (_, index) => index + 1);

  return (
    <div className="trip-summary">
      <section className="trip-summary-section">
        <h3 className="trip-summary-title">숙소와 공항</h3>
        <dl className="trip-summary-facts">
          <div>
            <dt>숙소</dt>
            <dd>
              {places.hotel_info.place_name}
              <span className="trip-summary-subtext">
                {places.hotel_area} · {places.hotel_reason}
              </span>
            </dd>
          </div>
          <div>
            <dt>입국 공항</dt>
            <dd>{places.arrival_airport_info.place_name}</dd>
          </div>
          <div>
            <dt>출국 공항</dt>
            <dd>{places.departure_airport_info.place_name}</dd>
          </div>
        </dl>
      </section>

      <ol className="trip-summary-days">
        {days.map((day) => {
          // 도시 계획이 없는 날은 활동 시간이 없어 공항↔숙소 이동만 하는 날이다
          const cityPlan = places.day_city_plans.find((plan) => plan.day === day);
          const dayPlaces = places.google_maps_places.filter((place) => place.day === day);

          return (
            <li key={day} className="trip-summary-day">
              <p className="trip-summary-day-head">
                <strong>{day}일차</strong>
                <span>{formatTripDate(tripDayDate(trip.input.entry_date, day))}</span>
                {cityPlan ? <span>{cityPlan.cities.join(" → ")}</span> : null}
              </p>
              {cityPlan ? null : <p className="trip-summary-note">이동만 하는 날이에요.</p>}
              {cityPlan && dayPlaces.length === 0 ? <p className="trip-summary-note">방문할 관광지가 없어요.</p> : null}
              {dayPlaces.length > 0 ? (
                <ul className="trip-summary-list">
                  {dayPlaces.map((place, index) => (
                    <li key={`${place.place_id}-${index}`} className="trip-summary-item">
                      <strong>
                        {place.place_name}
                        {place.request_id ? <span className="trip-badge">요청한 장소</span> : null}
                      </strong>
                      <span className="trip-summary-subtext">{place.planned_activity}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>

      {places.requested_place_exclusions.length > 0 ? (
        <section className="trip-summary-section">
          <h3 className="trip-summary-title">일정에 넣지 못한 요청 장소</h3>
          <ul className="trip-summary-list">
            {places.requested_place_exclusions.map((exclusion, index) => (
              <li key={`${exclusion.request_id}-${index}`} className="trip-summary-item">
                <strong>{exclusion.place_name}</strong>
                <span className="trip-summary-subtext">{exclusion.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
