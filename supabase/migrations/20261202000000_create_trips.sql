-- 여행 문서와 실행 기록(REFACTORING_PLAN.md 3단계)
-- trips: 여행 하나의 입력과 A(장소)·B(동선)·C(시간표) 결과. 링크에 쓰는 id는 추측할 수 없는 UUID다
-- trip_runs: 여행 생성·재실행 한 번의 상태와 진행 일차
-- 백엔드는 RLS를 우회하는 postgres 역할로 접속한다. 정책을 두지 않아 브라우저(anon 키)로는 접근할 수 없다

create table public.trips (
    id uuid primary key default gen_random_uuid(),
    mode text not null check (mode in ('ai', 'manual')),
    -- 문서가 도달한 단계: 생성 직후 input, A·B·C가 끝나면 places·routes·schedule
    stage text not null default 'input' check (stage in ('input', 'places', 'routes', 'schedule')),
    -- 저장할 때마다 1씩 오른다
    revision integer not null default 1,
    input jsonb not null,
    places jsonb,
    routes jsonb,
    schedule jsonb,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table public.trip_runs (
    id uuid primary key default gen_random_uuid(),
    trip_id uuid not null references public.trips (id) on delete cascade,
    -- 일부 날짜만 실패해도 실행이 끝나면 succeeded. 실패한 날은 문서의 실패 목록에 남는다
    status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed')),
    -- 지금 실행 중이거나 마지막으로 실행한 단계
    stage text check (stage in ('places', 'routes', 'schedule')),
    -- B·C에서 끝난 일차 수와 전체 일차 수
    done_days integer,
    total_days integer,
    error text,
    -- 실행을 시작할 때의 문서 revision
    base_revision integer not null,
    created_at timestamptz not null default now(),
    started_at timestamptz,
    finished_at timestamptz
);

-- 새로고침 때 여행의 최근 실행을 찾는다
create index trip_runs_trip_id_created_at_idx on public.trip_runs (trip_id, created_at desc);

-- 이 프로젝트는 이벤트 트리거가 새 테이블의 RLS를 켜지만, 다른 환경에 적용해도 같도록 명시한다
alter table public.trips enable row level security;
alter table public.trip_runs enable row level security;
