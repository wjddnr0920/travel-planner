"""영업시간을 여행 날짜 0시 기준 분 단위 영업 구간으로 바꾼다. DB 음식점과 Google에서 조회한 곳이 같은 형식을 쓴다.

영업 구간은 (시작 분, 끝 분) 목록이다. 자정을 넘겨 영업하면 끝 분이 1,440보다 크고, 전날 시작해 자정을 넘긴 영업은
당일 0시 이후 부분만 넣는다. 겹치거나 맞닿은 구간은 합친다. 영업시간을 모르면 None(미확인)이다.

- `build_opening_intervals`: DB의 요일별 영업 상태·영업 구간(음식점)
- `google_opening_intervals`: Google Places `regularOpeningHours`의 `periods`(관광지, DB에 없는 식당·카페·바)
"""

from datetime import date

MINUTES_PER_DAY = 1440


# 요일별 영업(요일, 시작 분, 끝 분)에서 여행 날짜의 영업 구간을 모은다.
# 요일은 Google·DB처럼 일요일=0이고, 끝 분은 자정을 넘기면 1,440보다 크다
def intervals_on_date(weekly: list[tuple[int, int, int]], travel_date: date) -> list[tuple[int, int]]:
    # Python은 월요일=0
    weekday = (travel_date.weekday() + 1) % 7
    previous_weekday = (weekday - 1) % 7

    intervals = []
    for day, start, end in weekly:
        if day == weekday:
            intervals.append((start, end))
        elif day == previous_weekday and end > MINUTES_PER_DAY:
            # 전날 시작해 자정을 넘긴 구간은 당일 0시 이후 부분만 쓴다
            intervals.append((max(start - MINUTES_PER_DAY, 0), end - MINUTES_PER_DAY))

    merged: list[tuple[int, int]] = []
    for start, end in sorted(intervals):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))

    return merged


# DB의 요일별 상태와 영업 구간(음식점). 요일 상태가 없거나(미수집) unknown이면 미확인이고,
# closed여도 전날 시작해 자정을 넘긴 구간은 반영한다
def build_opening_intervals(
    day_status: str | None,
    hour_rows: list[dict],
    travel_date: date,
) -> list[tuple[int, int]] | None:
    if day_status not in ("open", "closed"):
        return None

    def to_minutes(value: str) -> int:
        hour, minute = value.split(":")[:2]
        return int(hour) * 60 + int(minute)

    weekly = [
        (
            row["day_of_week"],
            to_minutes(row["open_time"]),
            to_minutes(row["close_time"]) + row["close_day_offset"] * MINUTES_PER_DAY,
        )
        for row in hour_rows
    ]
    return intervals_on_date(weekly, travel_date)


# Google Places regularOpeningHours의 periods. periods가 없으면 미확인이다.
# 닫는 시각이 없는 구간은 24시간 영업이다(Google은 항상 여는 곳을 일요일 0시에 열고 닫지 않는 구간 하나로 준다)
def google_opening_intervals(regular_hours: dict, travel_date: date) -> list[tuple[int, int]] | None:
    periods = regular_hours.get("periods")
    if not periods:
        return None

    # Google JSON은 0인 값(일요일, 0시, 0분)을 빼고 줄 수 있다
    def to_day_and_minutes(point: dict) -> tuple[int, int]:
        return point.get("day", 0), point.get("hour", 0) * 60 + point.get("minute", 0)

    weekly = []
    for period in periods:
        if "close" not in period:
            return [(0, MINUTES_PER_DAY)]

        open_day, start = to_day_and_minutes(period["open"])
        close_day, end = to_day_and_minutes(period["close"])
        # 닫는 요일이 다음 날이면(토요일 → 일요일 포함) 그만큼 끝 분을 늘린다
        weekly.append((open_day, start, end + (close_day - open_day) % 7 * MINUTES_PER_DAY))

    return intervals_on_date(weekly, travel_date)
