"""A(장소 계획) 단계의 도시·관광지·요청 장소·숙소·공항 모델.

- `DayCityPlan`: 하루의 권장 도시 방문 순서
- `DayPlace`, `DayPlacePlan`: LLM이 선정한 관광지와 방문 활동, 하루의 관광지 목록
- `GoogleMapsPlace`: 관광지 검색 결과(Place ID·좌표·주소)와 원래 일차·도시·방문 활동
- `RequestedPlace*`: 사용자 요청 장소(R1, R2…), 도시 판단·일차 배정, 단계별 제외 기록
- `HotelInfo`, `ArrivalAirportInfo`, `DepartureAirportInfo`, `AirportCandidate`: 숙소·공항 정보
- `AirportDirectoryItem`: 공항 선택 화면의 공항 목록 항목(취항 항공사 포함)
- `TripPlace`, `DayPlaces`, `PlaceAiNotes`, `PlacesDocument`: 편집용 장소 문서(trips.places).
  A는 결과를 이 형태로 저장하고, B 입력은 이 문서에서 만든다
"""

from typing import Literal

from pydantic import BaseModel, Field, ValidationInfo, field_validator

# 활동을 비워 둔 관광지의 활동
DEFAULT_PLANNED_ACTIVITY = "일반 관람"
# 직접 일정에 넣은 식당·카페·바의 활동(활동을 받지 않는다)
FOOD_ACTIVITIES = {"restaurant": "식사", "cafe": "카페·디저트", "bar": "술 한잔"}


class DayCityPlan(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    cities: list[str] = Field(
        min_length=1,
        description="해당 일차에 방문할 도시를 권장 방문 순서대로 작성",
    )
    reason: str = Field(description="해당 도시 조합과 방문 순서를 선정한 이유")


class DayPlace(BaseModel):
    city: str = Field(description="해당 관광지가 위치한 도시. 일차별 방문 도시 목록 중 하나여야 한다.")
    place_name: str = Field(description="관광지명")
    search_name: str = Field(description="Google Maps 검색용 이름. 여행 지역명 + 관광지명 형식")
    reason: str = Field(description="해당 관광지를 해당 날짜와 도시에 배치한 이유")
    planned_activity: str = Field(
        description=(
            "해당 관광지에서 실제로 수행할 활동과 관람 범위. 내부 관람, 외관 감상, 산책 등 체류 시간 추정에 필요한 내용을 구체적으로 작성한다. "
            "사용자 화면에 그대로 보이므로 해요체로 작성한다. "
            "관광지까지 가는 이동과 로프웨이·케이블카·등산로 이동은 쓰지 않는다."
        ),
    )


class DayPlacePlan(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    # 기본값을 두지 않아 응답 누락과 의도적으로 비운 날을 구분
    places: list[DayPlace] = Field(
        description="해당 일차에 방문할 관광지 목록. 관광지를 배치할 수 없는 날은 빈 목록",
    )


class GoogleMapsPlace(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    city: str = Field(description="관광지가 위치한 도시")
    search_name: str | None = Field(
        description="Google Maps 검색에 사용한 검색어. 자동완성으로 고른 요청 장소는 None",
    )
    planned_activity: str = Field(
        description="관광지 계획 단계에서 정한 활동과 관람 범위",
    )
    request_id: str | None = Field(
        default=None,
        description="사용자 요청 장소이면 요청 장소 번호. 추가로 선정한 관광지는 None",
    )

    place_name: str = Field(
        min_length=1, description="Google Maps 기준 관광지명"
    )
    place_id: str = Field(
        min_length=1, description="Google Maps Place ID"
    )
    latitude: float = Field(
        ge=-90, le=90, description="위도"
    )
    longitude: float = Field(
        ge=-180, le=180, description="경도"
    )
    address: str = Field(
        min_length=1, description="Google Maps 기준 주소"
    )


class PlaceIdMappingResult(BaseModel):
    google_maps_places: list[GoogleMapsPlace] = Field(
        description="관광지와 Google Maps Place ID의 매핑 결과",
    )


# 사용자 요청 장소: 자동완성으로 고른 장소, 도시 판단·일차 배정, 단계별 제외 기록
class RequestedPlace(BaseModel):
    request_id: str = Field(description="요청 장소 번호. 입력 순서대로 R1, R2 …")

    place_name: str = Field(min_length=1, description="Google Maps 기준 장소명")
    place_id: str = Field(min_length=1, description="Google Maps Place ID")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    address: str = Field(
        min_length=1,
        description="Google Maps 기준 주소. 한국어가 아닐 수 있음",
    )


class RequestedPlaceCity(BaseModel):
    request_id: str = Field(description="요청 장소 번호. 예: R1")
    city: str = Field(
        description="요청 장소가 위치한 도시. 일차별 도시 목록에 작성한 도시명을 그대로 사용",
    )
    reason: str = Field(description="주소를 바탕으로 도시를 판단한 근거")


class RequestedPlaceVisit(BaseModel):
    request_id: str = Field(description="요청 장소 번호. 예: R1")
    day: int = Field(ge=1, description="요청 장소를 배정한 여행 일차")
    planned_activity: str = Field(
        min_length=1,
        description=(
            "요청 장소에서 실제로 수행할 활동과 관람 범위. "
            "주변 장소를 함께 둘러보는 일정도 여기에 작성한다. 사용자 화면에 그대로 보이므로 해요체로 작성한다. "
            "관광지까지 가는 이동과 로프웨이·케이블카·등산로 이동은 쓰지 않는다."
        ),
    )
    reason: str = Field(description="요청 장소를 해당 일차에 배정한 이유")


class RequestedPlaceExclusion(BaseModel):
    request_id: str = Field(description="요청 장소 번호")
    place_name: str = Field(description="요청 장소명")
    stage: Literal["city_planning", "place_planning"] = Field(
        description="요청 장소를 제외한 단계",
    )
    reason: str = Field(description="제외 이유")


# 숙소·공항
class HotelInfo(BaseModel):
    place_name: str = Field(
        min_length=1,
        description="Google Maps 기준 호텔명",
    )
    place_id: str = Field(
        min_length=1,
        description="Google Maps Place ID",
    )
    latitude: float = Field(
        ge=-90, le=90, description="위도",
    )
    longitude: float = Field(
        ge=-180, le=180, description="경도",
    )
    address: str = Field(
        min_length=1,
        description="Google Maps 기준 주소",
    )


class ArrivalAirportInfo(BaseModel):
    place_name: str = Field(min_length=1, description="DB 기준 입국 공항명")
    place_id: str = Field(min_length=1, description="Google Maps Place ID")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    address: str = Field(min_length=1, description="DB 기준 공항 주소")


class DepartureAirportInfo(BaseModel):
    place_name: str = Field(min_length=1, description="DB 기준 출국 공항명")
    place_id: str = Field(min_length=1, description="Google Maps Place ID")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    address: str = Field(min_length=1, description="DB 기준 공항 주소")


class AirportCandidate(BaseModel):
    airport_code: str = Field(min_length=1, description="공항 코드")

    place_name: str = Field(min_length=1, description="DB 기준 공항명")
    place_id: str = Field(min_length=1, description="Google Maps Place ID")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    address: str = Field(min_length=1, description="DB 기준 공항 주소")


# 칸 이름은 공항 선택 화면이 쓰는 형태(프론트 AirportDirectoryItem)와 같다
class AirportDirectoryItem(BaseModel):
    airport_code: str = Field(description="공항 코드")
    airport_name: str = Field(description="DB 기준 공항명")
    prefecture: str | None = Field(description="공항이 있는 도도부현")
    service_area: str | None = Field(description="공항이 주로 맡는 여행 지역")
    google_place_id: str | None = Field(description="Google Maps Place ID")
    lat: float = Field(ge=-90, le=90, description="위도")
    lng: float = Field(ge=-180, le=180, description="경도")
    address: str | None = Field(description="DB 기준 공항 주소")
    airlines: list[str] = Field(description="운항 중이거나 운항 예정인 항공사 이름")


# 편집용 장소 문서(trips.places)
class TripPlace(BaseModel):
    place_id: str = Field(min_length=1, description="Google Maps Place ID")
    place_name: str = Field(min_length=1, description="Google Maps 기준 장소명")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    address: str = Field(min_length=1, description="Google Maps 기준 주소")
    city: str | None = Field(
        default=None,
        description="관광지가 속한 도시. A가 고른 관광지는 LLM이 정한 도시이고, 직접 추가한 관광지는 비어 있을 수 있다",
    )
    kind: Literal["attraction", "restaurant", "cafe", "bar"] = Field(
        default="attraction",
        description=(
            "관광지, 식당(끼니), 카페(카페·디저트·빵·화과자), 바. 식당·카페·바는 직접 일정에만 넣는다"
            "(AI 계획의 식당은 동선 단계에서 고르고, 카페·바는 관광지로 넣는다)"
        ),
    )
    planned_activity: str = Field(
        description=(
            f"할 활동. 비우면 관광지는 '{DEFAULT_PLANNED_ACTIVITY}', "
            "식당·카페·바는 종류별 활동(식사, 카페·디저트, 술 한잔)으로 저장한다"
        ),
    )
    request_id: str | None = Field(default=None, description="사용자 요청 장소이면 요청 장소 번호")
    restaurant_id: str | None = Field(
        default=None,
        description="식당·카페·바이면 DB 음식점 고유 ID. 지도·검색으로 고른 곳(DB에 없음)과 관광지는 None",
    )
    category: str | None = Field(
        default=None,
        description="식당·카페·바이면 음식 종류(restaurant_categories의 name). 지도·검색으로 고른 곳과 관광지는 None",
    )

    @field_validator("planned_activity")
    @classmethod
    def fill_blank_activity(cls, value: str, info: ValidationInfo) -> str:
        # 활동은 선택 입력이다. 식당·카페·바는 활동을 받지 않는다
        default = FOOD_ACTIVITIES.get(info.data.get("kind"), DEFAULT_PLANNED_ACTIVITY)
        return value.strip() or default


class DayPlaces(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    places: list[TripPlace] = Field(
        description=(
            "그날 방문할 관광지(직접 일정은 식당·카페·바 포함). AI 계획은 순서를 B가 정하고, 직접 일정은 동선 페이지의 순서다. "
            "이동만 하는 날은 비어 있다"
        ),
    )
    custom_order: bool = Field(
        default=False,
        description=(
            "직접 일정에서 동선 페이지의 앞으로·뒤로로 순서를 바꾼 날이면 True. "
            "바꾸지 않은 날은 화면이 장소를 더하거나 뺄 때마다 규칙대로(관광지는 넣은 순서, 식당은 가장 가까운 관광지 뒤) "
            "다시 놓고, 바꾼 날은 그 순서를 지키며 새 장소만 규칙대로 끼워 넣는다. AI 계획은 쓰지 않는다"
        ),
    )

    def cities(self) -> list[str]:
        """그날 관광지들의 도시를 처음 나온 순서대로 중복 없이 모은다. 도시가 없는 관광지는 건너뛴다."""
        return list(dict.fromkeys(place.city for place in self.places if place.city))


# A(장소 계획)의 기록. 편집 대상이 아니며 직접 일정 만들기에는 없다
class PlaceAiNotes(BaseModel):
    requested_places: list[RequestedPlace]
    requested_place_cities: list[RequestedPlaceCity]
    requested_place_visits: list[RequestedPlaceVisit]
    requested_place_exclusions: list[RequestedPlaceExclusion]
    day_city_plans: list[DayCityPlan]
    hotel_area: str
    hotel_reason: str
    day_place_plans: list[DayPlacePlan]


class PlacesDocument(BaseModel):
    days: list[DayPlaces] = Field(description="모든 일차의 관광지. 이동만 하는 날도 빈 목록으로 들어 있다")
    # AI 계획은 A가 항상 정하고, 직접 일정은 사용자가 고르기 전까지 None이다
    hotel: HotelInfo | None = Field(default=None, description="숙소")
    arrival_airport: ArrivalAirportInfo | None = Field(default=None, description="입국 공항")
    departure_airport: DepartureAirportInfo | None = Field(default=None, description="출국 공항")
    ai_notes: PlaceAiNotes | None = Field(default=None, description="A의 기록. 직접 일정 만들기는 None")
