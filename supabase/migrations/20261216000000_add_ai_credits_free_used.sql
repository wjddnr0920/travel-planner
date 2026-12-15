-- 실패해서 AI 사용권 없이 넘어간 횟수
-- ai_credits.free_used: refilled_on 날짜(한국 시간)에 쓴 무료 횟수. 실패한 실행의 사용권을 돌려줄 때와 실패한 날만 다시 만들 때
-- 하나씩 늘고, 하루 상한을 넘으면 돌려주지 않고 다시 만들 때도 사용권을 쓴다. 날짜가 바뀌면 0부터 다시 센다

alter table public.ai_credits
    add column free_used integer not null default 0 check (free_used >= 0);
