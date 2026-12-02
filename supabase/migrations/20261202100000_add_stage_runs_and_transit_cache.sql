-- 단계별 실행과 교통 구간 캐시(REFACTORING_PLAN.md 4단계)
-- trip_runs: 실행 한 번에 한 단계(A·B·C 중 하나)만 실행하고, B·C는 고른 날짜만 다시 계산할 수 있다
-- transit_cache: 출발·도착 장소와 출발 시각이 같은 구간의 실제 교통 조회 결과를 다시 쓴다

-- 날짜를 지정한 실행(B·C)에서 다시 계산할 일차 목록. null이면 전체 일차
alter table public.trip_runs add column days integer[];

-- 실행마다 한 단계만 실행하므로 만들 때 단계를 정한다(기존 실행에는 모두 schedule이 들어 있다)
alter table public.trip_runs alter column stage set not null;

-- 여행 하나에 대기·실행 중인 실행은 하나만 둔다. 확정·다시 시도가 겹쳐도 실행이 하나만 생긴다
create unique index trip_runs_one_active_per_trip_idx on public.trip_runs (trip_id)
    where status in ('queued', 'running');

create table public.transit_cache (
    origin_place_id text not null,
    destination_place_id text not null,
    departure_at timestamptz not null,
    -- 요청 출발 시각으로 실제 조회에 성공한 결과(TransitResult JSON). fallback·직선거리 추정은 저장하지 않는다
    result jsonb not null,
    -- 7일이 지난 결과는 쓰지 않고 다시 조회해 덮어쓴다
    created_at timestamptz not null default now(),
    primary key (origin_place_id, destination_place_id, departure_at)
);

-- 다른 테이블처럼 RLS를 켜고 정책은 두지 않는다(백엔드만 접속한다)
alter table public.transit_cache enable row level security;
