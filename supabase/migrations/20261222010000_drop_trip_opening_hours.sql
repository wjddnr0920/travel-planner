-- 여행 표의 영업시간 칸 지우기
-- 영업시간은 place_opening_hours에서 모든 여행이 함께 쓰므로, 여행마다 남기던 칸(trips.opening_hours)을 지운다
-- 이 칸을 쓰는 예전 서버를 새 서버로 바꾼 뒤에 적용한다

-- 새 표를 만든 뒤에 예전 서버가 더 조회한 값이 있으면 마저 옮긴다
insert into public.place_opening_hours (place_id, regular_hours, fetched_at)
select distinct on (hours.place_id) hours.place_id, hours.regular_hours, trips.created_at
from public.trips
cross join lateral jsonb_each(trips.opening_hours) as hours (place_id, regular_hours)
order by hours.place_id, trips.created_at desc
on conflict (place_id) do nothing;

alter table public.trips drop column opening_hours;
