"""일정 계획 규칙 상수.

여행 기간 상한, 글과 장소 수의 상한, AI 사용권 횟수, 입출국일 공항 여유 시간, 시간 단위, 식사 시간대, 음식점 검색 반경과 제외 업종,
조회한 교통 구간과 영업시간을 다시 쓰는 기간처럼 코드·프롬프트·모델 설명에 공통으로 쓰는 값을 모은다.
"""

from datetime import time

# 여행 기간 상한(일). 직접 만드는 일정의 상한이자 저장된 여행을 읽을 때 보는 상한이다.
# AI로 만들 때는 설정의 ai_max_trip_days로 더 짧게 제한한다(날이 늘수록 교통 조회·LLM 비용과 생성 시간이 함께 늘어난다)
MAX_TRIP_DAYS = 8

# AI에게 보내는 글과 장소 수의 상한(요금이 한없이 커지지 않게 한다).
# 활동은 사용자가 적은 글만 제한하고 AI가 쓴 활동은 더 길어도 둔다. 화면의 frontend/src/lib/itinerary.ts의 MAX_ACTIVITY_LENGTH와 같다
MAX_ACTIVITY_LENGTH = 150
# 장소 이름·주소. 화면에서 검색으로 고른 장소는 이보다 훨씬 짧다
MAX_PLACE_NAME_LENGTH = 200
MAX_PLACE_ADDRESS_LENGTH = 300
# 하루에 넣는 곳(관광지·카페·바와 식사, AI가 동선에서 뺀 곳) 수와 AI 계획에 요청하는 장소 수
MAX_PLACES_PER_DAY = 20
MAX_VISIT_PLACES = 20

# AI 사용권: 처음 쓸 때 받는 횟수와, 날짜(한국 시간)가 바뀌면 이보다 적을 때 채우는 횟수(더 많이 남아 있으면 그대로)
AI_CREDITS_ON_SIGNUP = 6
AI_CREDITS_DAILY = 3
AI_CREDITS_TIMEZONE_NAME = "Asia/Seoul"
# 실패 때문에 사용권을 쓰지 않고 넘어가는 하루 횟수. 실패한 실행의 사용권 돌려주기와 실패한 날만 다시 만들기를 합쳐 센다
# (화면 frontend/src/components/trip/TripRunStatus.tsx의 안내에도 이 수가 적혀 있다)
AI_FREE_RUNS_DAILY = 3

# 새로 넣은 곳에 채우는 머무는 시간과, 직접 고칠 수 있는 범위(분). 화면의 frontend/src/lib/itinerary.ts와 같다
DEFAULT_STAY_MINUTES = 60
MIN_STAY_MINUTES = 10
MAX_STAY_MINUTES = 600

# 입국 후 공항을 출발하기까지, 출국 전 공항에 도착해야 하는 여유 시간(시간)
ENTRY_AIRPORT_EXIT_HOURS = 1
DEPARTURE_AIRPORT_ARRIVAL_HOURS = 2

# 일정 시각의 기준 시간대와 시간표 단위(분)
TIMEZONE_NAME = "Asia/Tokyo"
TIME_BLOCK_MINUTES = 10

# 교통 구간 캐시를 다시 쓰는 기간(일). 지나면 시간표 개정 등을 반영하도록 다시 조회한다
TRANSIT_CACHE_DAYS = 7

# Google에서 조회한 영업시간을 모든 여행이 함께 쓰는 기간(일). 지나면 바뀐 영업시간을 반영하도록 다시 조회한다
OPENING_HOURS_CACHE_DAYS = 30

# 식사 후보에서 뺄 술 위주의 바 label. 식사 후보는 종류 범위(식당·이자카야·바)로 거르고,
# 바 종류 중 식사와 거리가 먼 이 label만 따로 뺀다(식당이 아닌 업종은 종류가 없어 후보에 들지 않는다)
EXCLUDED_MEAL_BAR_LABELS = ["라운지 바", "물담배 바", "와인 바", "칵테일바"]

# 식사 시작 허용 시간대(양 끝 포함)
MEAL_START_WINDOWS = {
    "lunch": (time(11, 0), time(13, 0)),
    "dinner": (time(17, 0), time(19, 0)),
}

# 식사 한 번의 소요 시간(분). 여행 페이스로 정하고, 식당까지의 이동 시간은 넣지 않는다
MEAL_MINUTES = {"널널": 90, "빼곡": 60}

# 음식점 수를 집계하는 식사 시작 시각 간격(분)
MEAL_SLOT_INTERVAL_MINUTES = 30

# 음식점 수를 집계하는 반경(m). 작은 반경부터 나열
RESTAURANT_RADII_M = (500, 1000)

# 지도 검색 결과에서 우리 식당을 찾을 때 한 번에 보내는 장소 ID 수. 구글 결과 목록이 한 번에 주는 곳 수(20곳)와 같다
MAX_PLACE_MATCHES = 20

# 음식점 반경 조회의 상한(m). 반경 조회 DB 함수가 3,000m를 넘으면 예외를 낸다
MAX_RESTAURANT_RADIUS_M = 3000

# B 자동 배정에서 식당을 찾는 반경(m). 앞 반경에 식사 시간 내내 영업하는 식당이 없으면 다음 반경으로 넓힌다
MEAL_RESTAURANT_RADII_M = (1000, 2000, 3000)

# 식사 기준 장소와 식당 사이 이동을 생략하는 직선거리 상한(m). 더 먼 식당은 시간표에서 이동을 실제로 조회한다
MEAL_MOVE_SKIP_MAX_M = 1000

# 시간표에서 식사가 시작 허용 시간대(MEAL_START_WINDOWS)보다 이만큼(분) 넘게 이르거나 늦게 시작하면 안내한다
MEAL_TIME_NOTICE_MINUTES = 30

# 출국일에 이동만 하는 날, 숙소 출발 시각을 직선거리 추정보다 더 앞당기는 여유(분)
DEPARTURE_MOVE_BUFFER_MINUTES = 30

# 교통편이 요청한 출발 시각보다 이만큼 넘게 늦게 출발하면, 그 시각엔 탈 수 있는 교통편이 없다고 안내한다(분).
# 운행이 끝난 로프웨이처럼 다음 날 첫 운행이 나오는 경우다. 배차가 드문 버스(30~40분 간격)는 안내하지 않는다
LATE_DEPARTURE_NOTICE_MINUTES = 60

# 음식점 무작위 배정 시드. None이면 실행마다 다른 결과
RESTAURANT_ASSIGNMENT_SEED = None
