"""식당 후기 다듬기.

게시글에서 뽑은 식당 평가(sentiment_evidence)를 식당 정보 화면에 보여 줄 후기 문장으로 다듬는다.
문장 규칙(끝맺음, 길이, 따옴표, 비속어)은 응답 직후 검사하고, 어기면 오류를 붙여 다시 묻는다.
"""

import re

from backend.models.llm_outputs import PolishedReviewsResult
from backend.models.restaurants import ReviewSource
from backend.prompts.review_polish import build_review_polish_prompt
from backend.services.llm import LlmFactory, invoke_validated

# 다듬은 문장의 끝맺음('~다는 후기예요.', '~라는 후기예요.')과 최대 글자 수
REVIEW_ENDING = "는 후기예요."
MAX_REVIEW_LENGTH = 100

QUOTE_CHARACTERS = "'\"‘’“”"
# 다듬은 문장에 남으면 안 되는 비속어. 초성으로 쓴 말(ㅈㄴ, ㅋㅋ 등)은 자모로 따로 찾는다
PROFANITIES = ("존나", "졸라", "존맛", "개맛", "씨발", "병신", "좆", "지랄")
JAMO_PATTERN = re.compile(r"[ㄱ-ㅎㅏ-ㅣ]+")


def validate_polished_reviews(result: PolishedReviewsResult, review_count: int) -> list[str]:
    """후기 번호가 빠짐없이 한 번씩 있는지와 문장 규칙을 지켰는지 확인한다."""
    errors = []

    numbers = [item.review_number for item in result.reviews]
    expected = range(1, review_count + 1)
    missing = [number for number in expected if number not in numbers]
    unknown = sorted({number for number in numbers if number not in expected})
    duplicated = sorted({number for number in numbers if numbers.count(number) > 1})
    if missing:
        errors.append(f"빠진 후기 번호: {missing}")
    if unknown:
        errors.append(f"없는 후기 번호: {unknown}")
    if duplicated:
        errors.append(f"중복된 후기 번호: {duplicated}")

    for item in result.reviews:
        text = item.text
        label = f"후기 {item.review_number}"
        if not text.endswith(REVIEW_ENDING) or text.count("후기예요") != 1:
            errors.append(f"{label}: 문장 끝에서 한 번만 '~다는 후기예요.'나 '~라는 후기예요.'로 끝내야 합니다.")
        if len(text) > MAX_REVIEW_LENGTH:
            errors.append(f"{label}: {len(text)}자로 {MAX_REVIEW_LENGTH}자를 넘습니다.")
        if any(character in text for character in QUOTE_CHARACTERS):
            errors.append(f"{label}: 따옴표로 인용한 말이 있습니다.")
        slang = [word for word in PROFANITIES if word in text] + JAMO_PATTERN.findall(text)
        if slang:
            errors.append(f"{label}: 비속어나 초성 표현이 남아 있습니다: {', '.join(slang)}")

    return errors


def polish_reviews(llm: LlmFactory, reviews: list[ReviewSource]) -> list[str]:
    """후기 여러 개를 한 번에 다듬어, 받은 순서대로 다듬은 문장을 돌려준다."""
    structured_model = llm.create("review_polish").with_structured_output(
        PolishedReviewsResult,
        method="json_schema",
    )
    result = invoke_validated(
        structured_model,
        build_review_polish_prompt(reviews),
        lambda response: validate_polished_reviews(response, len(reviews)),
        "후기 다듬기",
    )

    text_by_number = {item.review_number: item.text for item in result.reviews}
    return [text_by_number[number] for number in range(1, len(reviews) + 1)]
