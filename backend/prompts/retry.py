"""LLM 응답 검증 실패 시 재질문 프롬프트."""


def build_retry_prompt(prompt: str, errors: list[str]) -> str:
    # 원래 프롬프트 끝에 이전 응답이 어긴 규칙을 붙인다
    error_lines = "\n".join(f"- {error}" for error in errors)
    return f"""{prompt}

[이전 응답의 오류]
이전 응답이 아래 규칙을 지키지 않았다. 오류를 모두 고쳐 응답 전체를 다시 작성한다.
{error_lines}
"""
