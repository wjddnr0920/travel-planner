"""영업시간을 여행 날짜 0시 기준 분 단위 영업 구간으로 바꾸기(음식점 DB·관광지 Google Places 공용)."""

from datetime import date

from backend.services.opening_hours import build_opening_intervals, google_opening_intervals

# 금요일. Google·DB 요일 번호는 5, 전날(목요일)은 4
FRIDAY = date(2027, 1, 15)
SATURDAY = date(2027, 1, 16)
SUNDAY = date(2027, 1, 17)


def hours(day_of_week: int, open_time: str, close_time: str, offset: int = 0) -> dict:
    return {
        "day_of_week": day_of_week,
        "open_time": open_time,
        "close_time": close_time,
        "close_day_offset": offset,
    }


def period(open_day: int, open_hour: int, close_day: int, close_hour: int, close_minute: int = 0) -> dict:
    return {
        "open": {"day": open_day, "hour": open_hour, "minute": 0},
        "close": {"day": close_day, "hour": close_hour, "minute": close_minute},
    }


# 음식점(DB)


def test_opening_intervals_are_unknown_without_day_status():
    assert build_opening_intervals(None, [hours(5, "11:00:00", "14:00:00")], FRIDAY) is None
    assert build_opening_intervals("unknown", [], FRIDAY) is None


def test_opening_intervals_keep_break_time_and_merge_overlaps():
    rows = [
        hours(5, "11:00:00", "14:00:00"),
        hours(5, "13:30:00", "15:00:00"),
        hours(5, "17:00:00", "21:00:00"),
    ]

    assert build_opening_intervals("open", rows, FRIDAY) == [(660, 900), (1020, 1260)]


def test_opening_intervals_include_previous_day_after_midnight_even_if_closed():
    # 목요일 18:00 ~ 금요일 02:00 영업, 금요일 당일 시작 구간은 없음
    rows = [hours(4, "18:00:00", "02:00:00", offset=1)]

    assert build_opening_intervals("closed", rows, FRIDAY) == [(0, 120)]


def test_opening_intervals_ignore_previous_day_closing_before_midnight():
    assert build_opening_intervals("open", [hours(4, "11:00:00", "22:00:00")], FRIDAY) == []


# 관광지(Google Places regularOpeningHours)


def test_google_intervals_are_unknown_without_periods():
    assert google_opening_intervals({}, FRIDAY) is None
    # 설명 문자열만 있고 계산용 구간이 없으면 미확인
    assert google_opening_intervals({"weekdayDescriptions": ["금요일: 오전 9:00~오후 5:00"]}, FRIDAY) is None


def test_google_intervals_pick_travel_weekday_and_keep_break_time():
    regular_hours = {
        "periods": [
            period(4, 9, 4, 17),
            period(5, 10, 5, 14),
            period(5, 17, 5, 22, close_minute=30),
        ]
    }

    assert google_opening_intervals(regular_hours, FRIDAY) == [(600, 840), (1020, 1350)]


def test_google_intervals_are_empty_on_closed_day():
    # 월~목만 영업하면 금요일은 쉬는 날(미확인이 아님)
    regular_hours = {"periods": [period(day, 9, day, 17) for day in (1, 2, 3, 4)]}

    assert google_opening_intervals(regular_hours, FRIDAY) == []


def test_google_intervals_extend_past_midnight_and_carry_into_next_day():
    # 금요일 18:00 ~ 토요일 02:00
    regular_hours = {"periods": [period(5, 18, 6, 2)]}

    assert google_opening_intervals(regular_hours, FRIDAY) == [(1080, 1560)]
    assert google_opening_intervals(regular_hours, SATURDAY) == [(0, 120)]


def test_google_intervals_wrap_from_saturday_to_sunday():
    # 토요일 22:00 ~ 일요일 03:00(닫는 요일 번호가 여는 요일보다 작다)
    regular_hours = {"periods": [period(6, 22, 0, 3)]}

    assert google_opening_intervals(regular_hours, SUNDAY) == [(0, 180)]


def test_google_intervals_treat_period_without_close_as_always_open():
    regular_hours = {"periods": [{"open": {"day": 0, "hour": 0, "minute": 0}}]}

    assert google_opening_intervals(regular_hours, FRIDAY) == [(0, 1440)]


def test_google_intervals_fill_omitted_zero_values():
    # Google JSON은 0인 값(일요일, 0분)을 빼고 줄 수 있다
    regular_hours = {"periods": [{"open": {"hour": 10}, "close": {"hour": 18}}]}

    assert google_opening_intervals(regular_hours, SUNDAY) == [(600, 1080)]
