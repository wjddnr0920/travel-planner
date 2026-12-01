"""Browser Use 교통 조회 작업 지시와 경로 해석 프롬프트."""

from datetime import datetime


def build_transit_lookup_task(url: str, requested_at: datetime) -> str:
    # 요청 출발 일시를 설정하고 화면에 표시된 경로를 모두 읽게 하는 Browser Use 작업
    return f"""
다음 Google Maps URL을 열고 대중교통 경로 목록을 읽어라.

URL: {url}
요청 출발 일시(일본 현지 시각): {requested_at.isoformat()}

1. URL을 열고 대중교통 경로 목록이 로드될 때까지 기다린다.

2. 'Depart at'을 선택하고 요청 날짜를 설정한다.
    - input의 대상을 현재 시각이 표시된 시간 입력칸으로 지정하고,
     기존 값 전체를 숫자 네 자리 "{requested_at:%H%M}"로 교체한다.

3. 결과가 갱신되면 화면에 표시된 모든 경로를 표시 순서대로 한 줄씩 반환한다.
   각 줄에 출발 시각, 목적지 도착 시각, 전체 소요 시간, 주요 교통수단·노선을 적는다.
   오전·오후 및 다음 날 표시는 보존한다.

4. 경로 목록에 대중교통과 전 구간 도보가 섞여 있어도 모든 행을 반환한다.
   각 행에서 교통수단, 출발·도착 시각, 경로 전체 소요 시간을 읽는다.
   전 구간 도보 행에 시각이 없으면 '미표시'라고 적고 표시된 소요 시간을 반환한다.
   대중교통 행에 표시된 도보 구간 시간과 경로 전체 소요 시간을 구분한다.
"""


def build_transit_parse_prompt(requested_at: datetime, raw_result: str) -> str:
    # Browser Use가 읽은 경로 목록을 행 단위 후보로 구조화하는 프롬프트
    return f"""
아래 Google Maps 조회 결과에서 경로 목록을 추출하라.
요청 출발 일시는 {requested_at.isoformat()}이다.

- 경로 한 줄당 후보 하나를 만들고, 원래 순서를 유지한다.
- 목록 전후의 추천 문구나 최단 경로 요약을 별도 후보로 추가하지 않는다.
- 출발 시각, 도착 시각, 소요 시간, 노선은 반드시 같은 행에서 가져온다.
- 일시는 일본 현지 시각(+09:00)으로 작성하고, 자정을 넘기면 날짜도 반영한다.
- 걷는 구간이 포함된 버스·철도 경로는 walking_only=false이다.
- walking_only는 행마다 판단한다.
- duration_minutes에는 해당 행의 전체 소요 시간을 넣는다.
- 조회 실패이거나 읽을 수 있는 경로가 없으면 routes를 빈 목록으로 반환한다.

조회 결과:
{raw_result}
"""


def build_transit_duration_fallback_task(url: str) -> str:
    # 날짜·시간 설정을 바꾸지 않고 표시된 경로 중 최단 소요 시간을 읽게 하는 Browser Use 작업
    return f"""
다음 Google Maps URL을 열고, 화면에 표시된 경로 중
전체 소요 시간이 가장 짧은 경로의 소요 시간을 읽어라.

URL: {url}

[작업]
1. URL을 열고 경로 목록이 로드될 때까지 기다린다.
2. 날짜, 시간, Depart at, 출발지, 도착지, 교통수단 설정은 변경하지 않는다.
3. 표시된 경로들의 출발지부터 목적지까지 전체 소요 시간을 비교한다.
4. 도보 경로든 대중교통 경로든 가장 짧은 소요 시간을 선택한다.

[소요 시간 기준]
- 경로 전체의 소요 시간을 사용한다.
- 개별 도보 구간, 개별 탑승 구간, '몇 분 뒤 출발' 표시는 사용하지 않는다.
- 시간·분 표기를 총 분으로 변환한다.
  예: 1시간 25분 → 85분
- 10분 단위 올림이나 임의의 여유 시간을 추가하지 않는다.
- 날짜나 출발·도착 시각을 설정하거나 계산하지 않는다.
- 소요 시간이 명확히 표시되지 않으면 추측하지 않고 실패로 반환한다.

[반환]
- 성공: success=true, duration_minutes=총 분,
  route_summary=선택 경로의 교통수단과 화면에 표시된 소요 시간
- 실패: success=false, duration_minutes=null,
  route_summary=실패 이유
"""
