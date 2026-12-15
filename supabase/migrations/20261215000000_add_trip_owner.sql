-- 여행 주인
-- trips.owner_id: 여행을 만든 계정(Supabase Auth). 로그인한 주인만 여행을 보고 고친다.
-- 계정을 지우면 그 계정의 여행도 함께 지운다(찜·실행 기록은 여행을 따라 지워진다)

alter table public.trips add column owner_id uuid references auth.users (id) on delete cascade;

-- 로그인을 넣기 전에 만든 여행은 처음 가입한 계정에 붙인다
update public.trips set owner_id = (select id from auth.users order by created_at limit 1);

alter table public.trips alter column owner_id set not null;

-- 내 여행 목록: 주인별로 최근에 고친 순
create index trips_owner_updated_idx on public.trips (owner_id, updated_at desc);
