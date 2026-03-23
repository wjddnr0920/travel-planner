"""
웹 기반 수동 검증용 모듈.
"""

def build_demo_chatbot():
    """
    Gradio 데모 챗봇 빌더를 지연 로딩(lazy import)으로 노출한다.

    이유:
    - 패키지 import 시점에 Gradio 전체를 즉시 import하면,
      실행 환경(임시 디렉터리 등)에 따라 불필요한 초기화 오류가 날 수 있다.
    - 실제 데모 실행 시점에만 모듈을 불러오면 부작용을 줄일 수 있다.
    """
    from .demo_chatbot_gradio import build_demo_chatbot as _build_demo_chatbot

    return _build_demo_chatbot()


def build_parse_demo():
    """
    parse_user_request 전용 데모 빌더를 지연 로딩으로 노출한다.
    """
    from .parse_user_request_gradio import build_demo as _build_parse_demo

    return _build_parse_demo()


__all__ = ["build_demo_chatbot", "build_parse_demo"]
