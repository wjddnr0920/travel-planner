-- 여행의 찜한 식당
-- trip_saved_restaurants: 식당 둘러보기에서 찜한 DB 식당. 여행 문서와 따로 두어
-- AI가 만드는 중(문서를 저장할 수 없을 때)에도 찜할 수 있다. 여행을 지우면 함께 지운다

create table public.trip_saved_restaurants (
    trip_id uuid not null references public.trips (id) on delete cascade,
    restaurant_id bigint not null references public.restaurants (restaurant_id),
    -- 찜한 순서로 보여 준다
    created_at timestamptz not null default now(),
    primary key (trip_id, restaurant_id)
);

-- 다른 테이블처럼 RLS를 켜고 정책은 두지 않는다(백엔드만 접속한다)
alter table public.trip_saved_restaurants enable row level security;
