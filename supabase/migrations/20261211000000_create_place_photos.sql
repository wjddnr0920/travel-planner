-- 장소 사진
-- place_photos: Google 장소 사진을 장소 ID마다 한 장 받아 Storage에 둔 경로와 출처
-- 식당(restaurants.google_place_id)과 관광지(여행 문서의 place_id)가 같은 표를 쓴다
-- place-photos 버킷: 사진 파일을 두는 공개 버킷. 화면은 공개 주소로 바로 읽고, 올리기는 서버·노트북이 secret key로 한다

create table public.place_photos (
    place_id text primary key,
    -- 버킷 안의 경로(<place_id>/small.jpg, <place_id>/large.jpg)
    -- 사진이 없거나 받을 수 없는 장소(받아 본 사진 주소가 모두 없어진 곳)도 행을 남겨 Google에 다시 묻지 않는다
    -- 그때 경로와 출처는 null이다
    small_path text,
    large_path text,
    -- 사진을 찍은 사람의 Google 표시 이름과 프로필 링크(화면의 '사진: 이름' 표시)
    author_name text,
    author_uri text,
    -- 사진 원본을 보는 Google 지도 링크
    google_maps_uri text,
    fetched_at timestamptz not null default now()
);

-- 다른 테이블처럼 RLS를 켜고 정책은 두지 않는다(백엔드만 접속한다)
alter table public.place_photos enable row level security;

-- 작은 사진(긴 쪽 480px)과 큰 사진(긴 쪽 1200px) JPEG만 받는다. 파일 하나는 2MB까지
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('place-photos', 'place-photos', true, 2097152, array['image/jpeg']);
