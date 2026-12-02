import { formatTripDate } from "../../lib/tripFormat";
import type { TripDay, TripDayPlaces, TripPlacesDocument } from "../../types";

interface TripPlacesSummaryProps {
  tripDays: TripDay[];
  places: TripPlacesDocument;
}

// 그날 관광지들의 도시를 처음 나온 순서대로 중복 없이 모은다. 도시가 없는 관광지는 건너뛴다
function dayCities(dayPlaces: TripDayPlaces): string[] {
  return [...new Set(dayPlaces.places.flatMap((place) => (place.city ? [place.city] : [])))];
}

// ① 장소: 일차별 도시·관광지와 숙소·공항(읽기 전용)
export default function TripPlacesSummary({ tripDays, places }: TripPlacesSummaryProps) {
  const exclusions = places.ai_notes?.requested_place_exclusions ?? [];

  return (
    <div className="trip-summary">
      <section className="trip-summary-section">
        <h3 className="trip-summary-title">숙소와 공항</h3>
        <dl className="trip-summary-facts">
          <div>
            <dt>숙소</dt>
            <dd>
              {places.hotel.place_name}
              {places.ai_notes ? (
                <span className="trip-summary-subtext">
                  {places.ai_notes.hotel_area} · {places.ai_notes.hotel_reason}
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt>입국 공항</dt>
            <dd>{places.arrival_airport.place_name}</dd>
          </div>
          <div>
            <dt>출국 공항</dt>
            <dd>{places.departure_airport.place_name}</dd>
          </div>
        </dl>
      </section>

      <ol className="trip-summary-days">
        {places.days.map((dayPlaces) => {
          // 장소 문서와 일차 정보는 모두 여행의 모든 일차를 같은 순서로 담는다
          const tripDay = tripDays[dayPlaces.day - 1];
          const cities = dayCities(dayPlaces);

          return (
            <li key={dayPlaces.day} className="trip-summary-day">
              <p className="trip-summary-day-head">
                <strong>{dayPlaces.day}일차</strong>
                <span>{formatTripDate(tripDay.travel_date)}</span>
                {cities.length > 0 ? <span>{cities.join(" → ")}</span> : null}
              </p>
              {tripDay.move_only ? <p className="trip-summary-note">이동만 하는 날이에요.</p> : null}
              {!tripDay.move_only && dayPlaces.places.length === 0 ? (
                <p className="trip-summary-note">방문할 관광지가 없어요.</p>
              ) : null}
              {dayPlaces.places.length > 0 ? (
                <ul className="trip-summary-list">
                  {dayPlaces.places.map((place, index) => (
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

      {exclusions.length > 0 ? (
        <section className="trip-summary-section">
          <h3 className="trip-summary-title">일정에 넣지 못한 요청 장소</h3>
          <ul className="trip-summary-list">
            {exclusions.map((exclusion, index) => (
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
