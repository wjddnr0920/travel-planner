"""식당 둘러보기 화면의 응답 모델. 영업 중이고 종류가 정해진 식당만 보여 준다."""

from pydantic import BaseModel, Field


class RestaurantRegionCounts(BaseModel):
    """식당 둘러보기 첫 화면(지역 고르기)의 곳 수."""

    scope_counts: dict[str, int] = Field(description="큰 범위(식당, 이자카야·바, 카페·디저트)별 곳 수")
    prefecture_counts: dict[str, int] = Field(
        description="도도부현(DB의 영어 이름)별 곳 수. 식당이 없는 도도부현은 빠진다"
    )
