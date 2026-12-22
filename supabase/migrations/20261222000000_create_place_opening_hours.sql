-- 장소 영업시간
-- place_opening_hours: Google에서 조회한 정규 영업시간을 장소 ID마다 하나씩 두고 모든 여행이 함께 쓴다
-- 관광지와 DB에 없는 식당·카페·바가 대상이다. DB에 있는 식당의 영업시간은 restaurant_opening_hours에 따로 있다

create table public.place_opening_hours (
    place_id text primary key,
    -- Google Places의 regularOpeningHours 원본. 영업시간이 없는 곳(거리·동네 등)도 빈 값({})으로 남겨 Google에 다시 묻지 않는다
    regular_hours jsonb not null,
    -- 30일이 지난 값은 쓰지 않고 다시 조회해 덮어쓴다
    fetched_at timestamptz not null default now()
);

-- 다른 테이블처럼 RLS를 켜고 정책은 두지 않는다(백엔드만 접속한다)
alter table public.place_opening_hours enable row level security;

-- 여행마다 조회해 둔 값(trips.opening_hours)을 옮긴다. 여러 여행에 있는 장소는 가장 나중에 만든 여행의 값을 쓴다
-- 조회한 시각은 남아 있지 않아 여행을 만든 시각으로 적는다
insert into public.place_opening_hours (place_id, regular_hours, fetched_at)
select distinct on (hours.place_id) hours.place_id, hours.regular_hours, trips.created_at
from public.trips
cross join lateral jsonb_each(trips.opening_hours) as hours (place_id, regular_hours)
order by hours.place_id, trips.created_at desc;
