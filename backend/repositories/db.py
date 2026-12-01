"""Supabase Postgres 연결 엔진.

DATABASE_URL에는 Supabase Session pooler 연결 문자열을 넣는다.
"""

from sqlalchemy import Engine, create_engine


def create_db_engine(database_url: str | None) -> Engine:
    if not database_url:
        raise RuntimeError("DATABASE_URL 환경 변수가 설정되지 않았습니다.")

    # 오래 쉬어 끊긴 연결은 사용 전에 확인하고 다시 연결
    return create_engine(database_url, pool_pre_ping=True)
