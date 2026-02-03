from dotenv import load_dotenv

def pytest_configure():
    load_dotenv()  # 루트의 .env 로드
