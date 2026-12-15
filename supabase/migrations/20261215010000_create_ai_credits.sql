-- AI 사용권
-- ai_credits: 계정마다 남은 AI 실행 횟수와 마지막으로 채운 날짜(한국 시간). 처음 AI를 쓸 때 만든다.
-- 계정을 지우면 함께 지운다
-- trip_runs.charged: 이 실행에 사용권을 썼는지. 사용권을 쓴 실행이 실패로 끝나면 돌려준다

create table public.ai_credits (
    user_id uuid primary key references auth.users (id) on delete cascade,
    balance integer not null check (balance >= 0),
    refilled_on date not null
);

-- 다른 테이블처럼 RLS를 켜고 정책은 두지 않는다(백엔드만 접속한다)
alter table public.ai_credits enable row level security;

alter table public.trip_runs add column charged boolean not null default false;
