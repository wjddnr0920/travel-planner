-- 식당 정보 화면에 보여 줄 후기 문장
-- 게시글에서 뽑아 둔 평가 원문(sentiment_evidence)을 LLM으로 다듬어 저장한다. 원문은 그대로 둔다
-- 평가가 있는 글(has_review)만 채우고, 아직 다듬지 않은 후기는 null이다. 채우는 스크립트는 backend/jobs/polish_reviews.py다
alter table public.restaurant_visits add column review_text text;
