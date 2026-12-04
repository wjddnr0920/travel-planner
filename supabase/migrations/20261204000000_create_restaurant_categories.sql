-- 식당 둘러보기 페이지의 음식 종류
-- 가게는 label(Google 업종)에 연결된 종류로 나누고, label만으로 무엇을 파는지 알 수 없는 가게만 가게마다 정한다
-- restaurant_categories: 큰 범위(식당·이자카야·바·카페·디저트) 아래 종류 목록
-- restaurant_label_categories: label마다 종류에 연결하거나, 식당이 아니라 빼거나, 가게마다 정한다
-- restaurant_category_overrides: 가게마다 정한 종류
-- restaurant_category_view: 가게별 최종 종류

create table public.restaurant_categories (
    category_id smallint generated always as identity primary key,
    scope text not null check (scope in ('식당', '이자카야·바', '카페·디저트')),
    name text not null unique,
    -- 같은 큰 범위 안에서 보여 줄 순서
    sort_order smallint not null
);

create table public.restaurant_label_categories (
    label text primary key,
    -- category: 종류에 연결, excluded: 식당이 아니라 뺀다, per_restaurant: label만으로 알 수 없어 가게마다 정한다
    handling text not null check (handling in ('category', 'excluded', 'per_restaurant')),
    category_id smallint references public.restaurant_categories (category_id),
    -- 종류에 연결하는 label만 종류를 가진다
    check ((handling = 'category') = (category_id is not null))
);

create table public.restaurant_category_overrides (
    restaurant_id bigint primary key references public.restaurants (restaurant_id),
    category_id smallint not null references public.restaurant_categories (category_id)
);

-- 가게마다 정한 종류가 있으면 그것, 없으면 label에 연결된 종류.
-- label이 없거나 식당이 아닌 가게, 가게마다 정해야 하는데 아직 정하지 않은 가게는 category_id가 null이다.
-- security_invoker로 만들어 아래 테이블들의 RLS를 그대로 따른다
create view public.restaurant_category_view
with (security_invoker = true) as
select r.restaurant_id,
       coalesce(o.category_id, l.category_id) as category_id
from public.restaurants r
left join public.restaurant_category_overrides o on o.restaurant_id = r.restaurant_id
left join public.restaurant_label_categories l on l.label = r.label;

-- 다른 테이블처럼 RLS를 켜고 정책은 두지 않는다(백엔드만 접속한다)
alter table public.restaurant_categories enable row level security;
alter table public.restaurant_label_categories enable row level security;
alter table public.restaurant_category_overrides enable row level security;
