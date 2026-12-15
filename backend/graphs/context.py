"""그래프 실행 컨텍스트.

노드는 runtime.context.services로 외부 서비스를 쓴다. 날짜별 서브그래프를 호출할 때도 같은 컨텍스트를 넘긴다.
시간표 단계는 단계 하나 동안 쓸 교통 조회를 열어 transit에 넣고, 끝나면 닫는다.
"""

from dataclasses import dataclass

from backend.services.cached_transit import CachedTransitSession
from backend.services.container import Services


@dataclass(frozen=True)
class GraphContext:
    services: Services
    # 시간표 단계에서만 있다
    transit: CachedTransitSession | None = None
