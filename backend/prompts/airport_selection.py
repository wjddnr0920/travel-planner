"""공항 선정 프롬프트."""


def build_airport_selection_prompt(
    prefecture: str,
    candidate_text: str,
) -> str:
    # 공항 후보에서 여행 지역에 맞는 입국·출국 공항을 고르는 프롬프트
    return f"""
역할:
너는 일본 여행 지역에 적합한 입국·출국 공항을 선정하는 여행 플래너다.

[여행 지역]
{prefecture}

[공항 후보]
{candidate_text}

[선정 원칙]
1. 여행 지역을 대표하거나 해당 지역 여행에 일반적으로 이용되는 공항을 선택한다.
2. 공항이 여행 지역과 동일한 도도부현에 있어야 하는 것은 아니다.
3. 도시별 관광 동선이나 숙박 권역은 선정 기준에 포함하지 않는다.
4. 반드시 제공된 후보에 있는 공항 코드만 선택한다.
5. 현재는 입국·출국에 동일한 공항을 사용한다.
   arrival_airport_code와 departure_airport_code에 반드시 같은 코드를 작성한다.
6. 제공되지 않은 항공편 운항 여부나 정확한 교통 시간을 추측하지 않는다.

[출력]
- arrival_airport_code: 선택한 입국 공항 코드
- departure_airport_code: 입국 공항과 동일한 공항 코드
"""
