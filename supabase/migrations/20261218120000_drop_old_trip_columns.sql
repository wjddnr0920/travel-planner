-- 예전 여행 칸 지우기
-- 장소 문서(places)·동선 결과(routes)를 일정 문서(itinerary)로 합치고 두 DB의 여행을 모두 바꿔 확인했으므로 남겨 두었던 칸을 지운다
-- trips.places·routes: 예전 장소 문서와 동선 결과, trips.stage: 예전 화면 단계(지금은 일정·시간표로 계산한다),
-- trips.old_schedule: 새 모양으로 바꾸기 전의 시간표. stage의 값 검사도 칸과 함께 지워진다

alter table public.trips
    drop column places,
    drop column routes,
    drop column stage,
    drop column old_schedule;
