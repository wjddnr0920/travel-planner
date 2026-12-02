import { useMemo } from "react";

import GooglePlanMap from "../../components/GooglePlanMap";
import PlannerLayout from "../../components/planner/PlannerLayout";
import TripDaySection from "../../components/trip/TripDaySection";
import { ANCHOR_META, AnchorStop, PlaceStop, dayAnchorKinds, type AnchorKind } from "../../components/trip/TripStops";
import { mapFallbackQuery, toMapPoint } from "../../lib/tripMap";
import type { PlanRoutePoint, SelectedPlace, TripDayPlaces, TripPlacesDocument } from "../../types";
import type { TripStagePageProps } from "./tripStagePage";

interface PlaceReviewPageProps extends TripStagePageProps {
  // A가 끝나기 전(실행 중·실패)에는 없다
  places: TripPlacesDocument | null;
}

const ANCHOR_KINDS: AnchorKind[] = ["hotel", "arrival", "departure"];

// 출발지·도착지 종류에 맞는 숙소·공항
function anchorPlace(places: TripPlacesDocument, kind: AnchorKind): SelectedPlace {
  if (kind === "hotel") {
    return places.hotel;
  }
  return kind === "arrival" ? places.arrival_airport : places.departure_airport;
}

// 그날 관광지들의 도시를 처음 나온 순서대로 중복 없이 모은다. 도시가 없는 관광지는 건너뛴다
function dayCities(dayPlaces: TripDayPlaces): string[] {
  return [...new Set(dayPlaces.places.flatMap((place) => (place.city ? [place.city] : [])))];
}

// 고른 날의 지도 마커: 출발지 → 관광지(장소 문서 순서) → 도착지.
// 장소 문서와 일차 정보는 모두 여행의 모든 일차를 같은 순서로 담는다
function placeMapPoints(places: TripPlacesDocument, day: number, lastDay: number): PlanRoutePoint[] {
  const anchors = dayAnchorKinds(day, lastDay);
  const pointType = (kind: AnchorKind) => (kind === "hotel" ? "hotel" : "airport");

  return [
    toMapPoint(anchorPlace(places, anchors.start), pointType(anchors.start)),
    ...places.days[day - 1].places.map((place) => toMapPoint(place, "attraction")),
    toMapPoint(anchorPlace(places, anchors.end), pointType(anchors.end))
  ];
}

// ① 장소: 숙소·공항과 일차별 관광지(읽기 전용)
export default function PlaceReviewPage({
  data,
  places,
  selectedDay,
  onSelectDay,
  mapFitRequestId,
  rail,
  head
}: PlaceReviewPageProps) {
  const tripDays = data.trip_days;
  const lastDay = tripDays.length;
  const mapPoints = useMemo(
    () => (places ? placeMapPoints(places, selectedDay, lastDay) : []),
    [places, selectedDay, lastDay]
  );
  const exclusions = places?.ai_notes?.requested_place_exclusions ?? [];

  return (
    <PlannerLayout
      rail={rail}
      sidebar={
        <>
          {head}
          {places ? (
            <>
              <section className="schedule-info-card" aria-label="숙소와 공항">
                <div className="schedule-info-head">
                  <h3>숙소와 공항</h3>
                </div>
                <ul className="schedule-info-list">
                  {ANCHOR_KINDS.map((kind) => (
                    <li key={kind} className={`schedule-info-item schedule-info-item-${kind}`}>
                      <div className="schedule-info-main">
                        <span className={`schedule-info-icon-wrap schedule-info-icon-wrap-${kind}`}>
                          <img className="schedule-info-icon" src={ANCHOR_META[kind].icon} alt="" />
                        </span>
                        <p className="schedule-info-label">{ANCHOR_META[kind].label}</p>
                        <p className="schedule-info-value">{anchorPlace(places, kind).place_name}</p>
                      </div>
                    </li>
                  ))}
                </ul>
                {places.ai_notes ? (
                  <p className="trip-day-note">
                    숙박 권역: {places.ai_notes.hotel_area} · {places.ai_notes.hotel_reason}
                  </p>
                ) : null}
              </section>

              <div className="itinerary-stack">
                {places.days.map((dayPlaces) => {
                  const tripDay = tripDays[dayPlaces.day - 1];
                  const anchors = dayAnchorKinds(dayPlaces.day, lastDay);
                  const cities = dayCities(dayPlaces);

                  return (
                    <TripDaySection
                      key={dayPlaces.day}
                      day={dayPlaces.day}
                      travelDate={tripDay.travel_date}
                      detail={cities.length > 0 ? cities.join(" → ") : undefined}
                      moveOnly={tripDay.move_only}
                      selected={dayPlaces.day === selectedDay}
                      onSelect={onSelectDay}
                    >
                      {!tripDay.move_only && dayPlaces.places.length === 0 ? (
                        <p className="trip-day-note">방문할 관광지가 없어요.</p>
                      ) : null}
                      <ul className="itinerary-stop-list">
                        <AnchorStop kind={anchors.start} placeName={anchorPlace(places, anchors.start).place_name} />
                        {dayPlaces.places.map((place, index) => (
                          <PlaceStop
                            key={place.place_id}
                            number={index + 1}
                            title={place.place_name}
                            badge={place.request_id ? "요청한 장소" : undefined}
                            memo={place.planned_activity}
                          />
                        ))}
                        <AnchorStop kind={anchors.end} placeName={anchorPlace(places, anchors.end).place_name} />
                      </ul>
                    </TripDaySection>
                  );
                })}
              </div>

              {exclusions.length > 0 ? (
                <section className="trip-summary-section trip-planner-section">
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
            </>
          ) : null}
        </>
      }
      map={
        <GooglePlanMap
          points={mapPoints}
          fallbackQuery={mapFallbackQuery(data.trip.input.prefecture)}
          routeFitRequestId={mapFitRequestId}
          showSearchPanel={false}
          showMapPlaceSearch={false}
        />
      }
    />
  );
}
