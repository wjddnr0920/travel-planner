"""일정 문서(trips.itinerary) 모델. 일차별 장소·순서·식당·머무는 시간과 숙소·공항을 담는다.

AI 일정은 장소 계획(A)이 처음 만들고, 직접 일정은 화면의 초안으로 시작한다. 사용자가 고치고,
동선(B)은 순서와 식당을 바꾼다. 시간표(C)는 이 순서와 머무는 시간 그대로 만든다.

- `StopStay`: 머무는 시간과 그 시간을 정한 쪽
- `VisitStop`, `MealStop`, `ItineraryStop`: 들를 곳(관광지·카페·바), 점심·저녁, 그날 순서에 놓는 칸
- `MealRestaurant`: 식사의 식당
- `ExcludedStop`, `MissedMeal`: AI가 동선에서 뺀 곳, 넣지 못한 끼니
- `ItineraryDay`, `Itinerary`: 하루 일정, 여행 전체 일정
"""

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from backend.models.places import ArrivalAirportInfo, DepartureAirportInfo, HotelInfo, PlaceAiNotes
from backend.models.trip_days import MealType

# DB 음식점 고유 ID의 모양
RESTAURANT_ID_PATTERN = r"^\d{1,18}$"

# 카페·바의 활동. 사용자에게 받지 않고 관람 시간 조사에만 쓴다
DRINK_ACTIVITIES = {"cafe": "카페·디저트", "bar": "술 한잔"}


class StopStay(BaseModel):
    minutes: int = Field(ge=1, description="머무는 시간(분)")
    source: Literal["default", "user", "ai"] = Field(
        description=(
            "default: 장소를 넣을 때 채운 값(동선을 만들면 AI가 조사한 시간으로 바꾼다), "
            "user: 직접 고친 값(동선을 다시 만들어도 그대로 둔다), ai: AI가 정한 값"
        ),
    )


# 들를 곳: 관광지, 카페(카페·디저트·빵·화과자), 바
class VisitStop(BaseModel):
    id: str = Field(min_length=1, max_length=64, description="화면과 문서에서 이 칸을 가리키는 값. 옮기거나 고쳐도 그대로다")
    kind: Literal["attraction", "cafe", "bar"] = Field(description="관광지, 카페, 바")
    place_id: str = Field(min_length=1, description="Google Maps Place ID")
    place_name: str = Field(min_length=1, description="Google Maps 기준 장소명")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    address: str = Field(min_length=1, description="Google Maps 기준 주소")
    city: str | None = Field(
        default=None,
        description="관광지가 속한 도시. A가 고른 관광지는 LLM이 정한 도시이고, 직접 추가한 곳은 비어 있을 수 있다",
    )
    planned_activity: Annotated[str, StringConstraints(strip_whitespace=True)] = Field(
        default="",
        description="관광지에서 할 활동. 비우면 빈 칸 그대로 저장하고 동선을 만들 때 AI가 채운다. 카페·바는 받지 않는다",
    )
    request_id: str | None = Field(default=None, description="사용자 요청 장소이면 요청 장소 번호")
    restaurant_id: str | None = Field(
        default=None,
        pattern=RESTAURANT_ID_PATTERN,
        description="카페·바이면 DB 음식점 고유 ID. 지도·검색으로 고른 곳(DB에 없음)과 관광지는 None",
    )
    category: str | None = Field(
        default=None,
        description="카페·바이면 음식 종류(restaurant_categories의 name). 지도·검색으로 고른 곳과 관광지는 None",
    )
    added_by: Literal["ai", "user"] = Field(
        description="장소 계획이 골랐는지(ai) 사용자가 넣었는지(user). 사용자가 넣은 곳은 동선을 만들 때 되도록 빼지 않는다",
    )
    stay: StopStay


class MealRestaurant(BaseModel):
    restaurant_id: str | None = Field(
        pattern=RESTAURANT_ID_PATTERN,
        description="DB 음식점 고유 ID. 지도·검색으로 고른 식당(DB에 없음)은 None",
    )
    google_place_id: str = Field(min_length=1, description="Google Maps Place ID")
    name: str = Field(min_length=1, description="식당 이름")
    latitude: float = Field(ge=-90, le=90, description="위도")
    longitude: float = Field(ge=-180, le=180, description="경도")
    address: str = Field(min_length=1, description="주소")
    category: str | None = Field(description="음식 종류(지도에 찍는 그림). 지도·검색으로 고른 식당은 None")


# 점심·저녁. 하루에 하나씩만 두고, 점심이 저녁보다 앞이다
class MealStop(BaseModel):
    id: str = Field(min_length=1, max_length=64, description="화면과 문서에서 이 칸을 가리키는 값. 옮기거나 고쳐도 그대로다")
    kind: Literal["meal"]
    meal_type: MealType
    restaurant: MealRestaurant | None = Field(description="AI가 맞는 식당을 찾지 못했으면 None")
    planned_start: str | None = Field(
        pattern=r"^([01]\d|2[0-3]):[0-5]\d$",
        description="AI가 정한 시작 시각(HH:MM). 직접 넣었거나 그날을 고친 뒤에는 None",
    )
    chosen: bool = Field(description="직접 고른 식당인지. 동선을 다시 만들어도 그 끼니에 그대로 둔다")
    stay: StopStay


ItineraryStop = Annotated[VisitStop | MealStop, Field(discriminator="kind")]


class ExcludedStop(BaseModel):
    place: VisitStop
    reason: str = Field(description="AI가 동선에서 뺀 이유")


class MissedMeal(BaseModel):
    meal_type: MealType
    reason: str = Field(description="AI가 넣지 못한 이유")


class ItineraryDay(BaseModel):
    day: int = Field(ge=1, description="여행 일차")
    stops: list[ItineraryStop] = Field(description="들를 곳과 점심·저녁을 가는 순서대로. 이 순서로 시간표를 만든다")
    excluded: list[ExcludedStop] = Field(default_factory=list, description="AI가 동선에서 뺀 곳. 다시 최적화하면 함께 살펴본다")
    missed_meals: list[MissedMeal] = Field(default_factory=list, description="AI가 넣지 못한 끼니")
    ai_routed: bool = Field(default=False, description="AI가 이날 순서와 식당을 정한 적이 있는지")
    route_failure: str | None = Field(
        default=None,
        description="마지막으로 AI 동선을 만들 때 이날만 실패했으면 화면에 보여 줄 이유. 다시 만들면 지운다",
    )

    def visits(self) -> list[VisitStop]:
        """그날 들를 곳(관광지·카페·바)을 순서대로 모은다."""
        return [stop for stop in self.stops if isinstance(stop, VisitStop)]

    def visits_with_excluded(self) -> list[VisitStop]:
        """그날 들를 곳 뒤에 AI가 동선에서 뺀 곳을 이어 모은다. AI 동선을 다시 만들 때 함께 살펴보는 곳들이다."""
        return [*self.visits(), *(item.place for item in self.excluded)]

    def meals(self) -> list[MealStop]:
        """그날 식사를 순서대로 모은다."""
        return [stop for stop in self.stops if isinstance(stop, MealStop)]


class Itinerary(BaseModel):
    days: list[ItineraryDay] = Field(description="모든 일차. 이동만 하는 날과 빈 날도 들어 있다")
    # AI 일정은 A가 정하고, 직접 일정은 사용자가 고르기 전까지 None이다
    hotel: HotelInfo | None = Field(default=None, description="숙소")
    arrival_airport: ArrivalAirportInfo | None = Field(default=None, description="입국 공항")
    departure_airport: DepartureAirportInfo | None = Field(default=None, description="출국 공항")
    ai_notes: PlaceAiNotes | None = Field(default=None, description="A의 기록. 직접 일정은 None")
