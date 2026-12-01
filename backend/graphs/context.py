"""그래프 실행 컨텍스트.

노드는 runtime.context.services로 외부 서비스를 쓴다. 날짜별 서브그래프를 호출할 때도 같은 컨텍스트를 넘긴다.
"""

from dataclasses import dataclass

from backend.services.container import Services


@dataclass(frozen=True)
class GraphContext:
    services: Services
