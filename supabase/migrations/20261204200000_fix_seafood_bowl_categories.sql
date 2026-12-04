-- 가게마다 정한 해산물 덮밥집 9곳의 종류를 장어·덮밥에서 스시·해산물로 옮긴다.
-- label "해산물 돈부리 전문점"은 스시·해산물인데, 가게마다 정한 해산물 덮밥집만 장어·덮밥에 들어가 있었다
update public.restaurant_category_overrides
set category_id = (select category_id from public.restaurant_categories where name = '스시·해산물')
where restaurant_id in (
    1960,  -- Fisherman-tei: 굴·해물 덮밥
    1004,  -- Gokakuya: 카이센동
    304,   -- Kachuu Furusatokan: 치리멘동
    2336,  -- Tsukiu: 참치·연어알 덮밥
    2561,  -- Yurantei: 시라스동
    1711,  -- 쇼쿠도 미츠: 카이센동
    2704,  -- 와사이 야쿠라: 시라스동
    1797,  -- 우니 무라카미: 성게 덮밥
    3463   -- 우토로 어협 부인부식당: 연어알·성게 덮밥
);
