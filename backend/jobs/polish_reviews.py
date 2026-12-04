"""식당 후기 다듬기 실행 스크립트.

후기 문장(restaurant_visits.review_text)이 비어 있는 후기를 Gemini로 다듬어 저장한다.
이미 다듬은 후기는 건드리지 않으므로, 게시글 데이터에 후기가 늘어나면 다시 실행해 새 후기만 채운다.
다듬기에 실패한 묶음은 건너뛰고 기록하며, 다시 실행하면 남은 후기만 다듬는다.

저장소 루트에서 `uv run python -m backend.jobs.polish_reviews`로 실행한다.
"""

import logging
from concurrent.futures import ThreadPoolExecutor, as_completed

from backend.config import get_settings
from backend.models.restaurants import ReviewSource
from backend.repositories.db import create_db_engine
from backend.repositories.restaurants import RestaurantRepository
from backend.services.llm import LlmFactory
from backend.services.review_polish import polish_reviews

# 한 번에 다듬는 후기 수와 동시에 다듬는 묶음 수
BATCH_SIZE = 30
MAX_WORKERS = 4

logger = logging.getLogger("polish_reviews")


def main() -> None:
    # 진행 상황은 이 스크립트 로그로 남기고, 외부 라이브러리는 경고(재질문 등)만 남긴다
    logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(levelname)s %(message)s")
    logger.setLevel(logging.INFO)

    settings = get_settings()
    repository = RestaurantRepository(create_db_engine(settings.database_url))
    llm = LlmFactory(settings.google_api_key)

    reviews = repository.list_reviews_to_polish()
    batches = [reviews[start:start + BATCH_SIZE] for start in range(0, len(reviews), BATCH_SIZE)]
    logger.info("다듬을 후기 %d건, 묶음 %d개", len(reviews), len(batches))

    def polish_and_save(batch: list[ReviewSource]) -> None:
        repository.save_review_texts(batch, polish_reviews(llm, batch))

    saved = failed = 0
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = {executor.submit(polish_and_save, batch): batch for batch in batches}
        for future in as_completed(futures):
            batch = futures[future]
            # Gemini 호출, 응답 검증, 저장 중 하나라도 실패한 묶음은 건너뛰고 다음 실행에 맡긴다
            try:
                future.result()
            except Exception:
                failed += len(batch)
                logger.exception("묶음 다듬기 실패(게시글 %s부터 %d건)", batch[0].post_id, len(batch))
            else:
                saved += len(batch)
            logger.info("저장 %d건, 실패 %d건 / 전체 %d건", saved, failed, len(reviews))


if __name__ == "__main__":
    main()
