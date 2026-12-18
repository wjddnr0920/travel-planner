-- 일정 문서
-- trips.itinerary: 일차별 장소·순서·식당·머무는 시간과 숙소·공항. 따로 두던 장소 문서(places)와 동선 결과(routes)를 하나로 합친 것이다
-- trips.opening_hours: 이 여행에서 Google에 조회한 정규 영업시간(장소 ID별). 같은 곳을 다시 조회하지 않으려고 남긴다
-- trips.old_schedule: 이미 만든 여행을 새 모양으로 바꾸기 전의 시간표(backend/jobs/convert_trips.py가 채운다)
-- 예전 칸(places, routes, stage)과 old_schedule은 바꾼 여행을 확인한 뒤 따로 지운다

alter table public.trips
    add column itinerary jsonb,
    add column opening_hours jsonb not null default '{}'::jsonb,
    add column old_schedule jsonb;
