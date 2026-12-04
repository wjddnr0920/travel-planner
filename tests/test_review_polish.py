"""후기 다듬기의 문장 규칙 검사와 다듬은 문장 순서(가짜 LLM 사용)."""

from backend.models.llm_outputs import PolishedReview, PolishedReviewsResult
from backend.models.restaurants import ReviewSource
from backend.services.review_polish import polish_reviews, validate_polished_reviews
from tests.fakes import FakeLlm

REVIEWS = [
    ReviewSource(post_id="10", restaurant_id="1", category="라멘", sentiment="만족", evidence="국물 존맛"),
    ReviewSource(post_id="11", restaurant_id="2", category=None, sentiment="보통", evidence="그냥 평범."),
]
ENDING_ERROR = "문장 끝에서 한 번만 '~다는 후기예요.'나 '~라는 후기예요.'로 끝내야 합니다."


def polished(*texts: str) -> PolishedReviewsResult:
    return PolishedReviewsResult(
        reviews=[PolishedReview(review_number=number, text=text) for number, text in enumerate(texts, start=1)]
    )


def test_valid_reviews_have_no_errors():
    assert validate_polished_reviews(polished("국물이 아주 맛있다는 후기예요.", "평범한 맛이라는 후기예요."), 2) == []


def test_review_numbers_must_appear_once_each():
    result = PolishedReviewsResult(
        reviews=[PolishedReview(review_number=number, text="좋다는 후기예요.") for number in (1, 1, 3)]
    )

    assert validate_polished_reviews(result, 2) == [
        "빠진 후기 번호: [2]",
        "없는 후기 번호: [3]",
        "중복된 후기 번호: [1]",
    ]


def test_sentence_rules():
    result = polished(
        "국물이 아주 맛있어요.",
        "가" * 95 + "다는 후기예요.",
        "'존맛'이라는 후기예요.",
        "ㅋㅋ 맛있다는 후기예요. 또 가겠다는 후기예요.",
    )

    assert validate_polished_reviews(result, 4) == [
        f"후기 1: {ENDING_ERROR}",
        "후기 2: 103자로 100자를 넘습니다.",
        "후기 3: 따옴표로 인용한 말이 있습니다.",
        "후기 3: 비속어나 초성 표현이 남아 있습니다: 존맛",
        f"후기 4: {ENDING_ERROR}",
        "후기 4: 비속어나 초성 표현이 남아 있습니다: ㅋㅋ",
    ]


def test_polish_reviews_returns_texts_in_review_order():
    # 응답의 후기 번호 순서가 바뀌어도 받은 후기 순서대로 돌려준다
    llm = FakeLlm({
        "review_polish": lambda prompt: {
            "reviews": [
                {"review_number": 2, "text": "평범한 맛이라는 후기예요."},
                {"review_number": 1, "text": "국물이 아주 맛있다는 후기예요."},
            ]
        }
    })

    assert polish_reviews(llm, REVIEWS) == ["국물이 아주 맛있다는 후기예요.", "평범한 맛이라는 후기예요."]

    # 음식 종류가 없는 식당은 "없음"으로 넘긴다
    prompt = llm.prompts["review_polish"][0]
    assert "후기 1\n- 음식 종류: 라멘\n- 평가: 만족\n- 원문: 국물 존맛" in prompt
    assert "후기 2\n- 음식 종류: 없음\n- 평가: 보통\n- 원문: 그냥 평범." in prompt


def test_polish_reviews_asks_again_when_rules_are_broken():
    # 첫 응답에서 2번 후기가 빠져 오류를 붙여 다시 묻는다
    responses = [
        {"reviews": [{"review_number": 1, "text": "국물이 아주 맛있다는 후기예요."}]},
        {
            "reviews": [
                {"review_number": 1, "text": "국물이 아주 맛있다는 후기예요."},
                {"review_number": 2, "text": "평범한 맛이라는 후기예요."},
            ]
        },
    ]
    llm = FakeLlm({"review_polish": lambda prompt: responses.pop(0)})

    assert polish_reviews(llm, REVIEWS) == ["국물이 아주 맛있다는 후기예요.", "평범한 맛이라는 후기예요."]
    assert "- 빠진 후기 번호: [2]" in llm.prompts["review_polish"][1]
