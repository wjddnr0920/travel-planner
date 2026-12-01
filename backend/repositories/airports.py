"""공항 후보와 공항 선택 화면용 공항 목록 조회."""

from sqlalchemy import Engine, text

from backend.models.places import AirportCandidate, AirportDirectoryItem


class AirportRepository:
    def __init__(self, engine: Engine):
        self._engine = engine

    def list_candidates(self) -> list[AirportCandidate]:
        """공항 테이블 전체를 공항 코드 순으로 읽어 공항 코드와 장소 정보를 준비한다."""
        query = text(
            """
            select airport_code, airport_name, google_place_id, lat, lng, address
            from public.airports
            order by airport_code
            """
        )
        with self._engine.connect() as conn:
            rows = conn.execute(query).mappings().all()

        airports: list[AirportCandidate] = []
        seen_codes: set[str] = set()

        for row in rows:
            # 공통 필드가 비어 있으면 모델 검증 오류 발생
            airport = AirportCandidate(
                airport_code=(row["airport_code"] or "").strip().upper(),
                place_name=(row["airport_name"] or "").strip(),
                place_id=(row["google_place_id"] or "").strip(),
                latitude=row["lat"],
                longitude=row["lng"],
                address=(row["address"] or "").strip(),
            )

            if airport.airport_code in seen_codes:
                raise ValueError(
                    f"DB에 중복 공항 코드가 있습니다: {airport.airport_code}"
                )

            seen_codes.add(airport.airport_code)
            airports.append(airport)

        if not airports:
            raise ValueError("조회된 공항 후보가 없습니다.")

        return airports

    def list_directory(self) -> list[AirportDirectoryItem]:
        """공항 선택 화면용 공항 목록. 운항 중이거나 운항 예정인 항공사 이름을 함께 묶는다."""
        # 공항 테이블에 기본 키가 없어 고른 칸 전부로 묶는다
        query = text(
            """
            select
                a.airport_code,
                a.airport_name,
                a.prefecture,
                a.service_area,
                a.google_place_id,
                a.lat,
                a.lng,
                a.address,
                coalesce(
                    array_agg(distinct aa.airline_name order by aa.airline_name)
                        filter (where aa.status in ('active', 'scheduled')),
                    array[]::text[]
                ) as airlines
            from public.airports a
            left join public.airport_airlines aa on aa.airport_code = a.airport_code
            group by
                a.airport_code,
                a.airport_name,
                a.prefecture,
                a.service_area,
                a.google_place_id,
                a.lat,
                a.lng,
                a.address
            order by a.service_area nulls last, a.airport_code
            """
        )
        with self._engine.connect() as conn:
            rows = conn.execute(query).mappings().all()

        return [AirportDirectoryItem(**row) for row in rows]
