import logging
from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger(__name__)

INSECURE_JWT_SECRET_DEFAULT = "change-me-in-production"


class Settings(BaseSettings):
    PROJECT_NAME: str = "KCPEC Platform API"
    API_V1_PREFIX: str = "/api/v1"

    DATABASE_URL: str = Field(
        default="postgresql+psycopg2://kcpec:kcpec@localhost:5432/kcpec",
    )

    JWT_SECRET_KEY: str = Field(default=INSECURE_JWT_SECRET_DEFAULT)
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    # 로그인 세션 쿠키에 Secure 플래그를 붙일지 여부.
    # https 로 서비스 중이면 반드시 True 여야 하고, 아직 도메인/인증서가 없어
    # http 로만 서비스 중이면 False 로 둬야 브라우저가 쿠키를 실제로 저장한다
    # (Secure 쿠키는 http 응답에서는 브라우저가 무조건 무시하고 버림).
    COOKIE_SECURE: bool = True

    CORS_ORIGINS: list[str] = ["http://localhost:3000"]

    TOSS_SECRET_KEY: str | None = None
    TOSS_API_BASE: str = "https://api.tosspayments.com"
    # 온라인 강의 전용 토스 상점(직접 계약, 2026-10 승인). 클라이언트/시크릿
    # 키가 둘 다 있을 때만 강의 결제를 이 상점으로 받고, 나머지(심리상담·
    # 구속수용자 교육, 상담이 섞인 묶음)와 기존 결제는 TOSS_SECRET_KEY
    # 상점(아임웹 경유 iw_kcpecg1vyc)을 그대로 쓴다. app/core/toss.py 참고.
    TOSS_COURSE_MID: str = "kcpecbs0xp"
    TOSS_COURSE_CLIENT_KEY: str | None = None
    TOSS_COURSE_SECRET_KEY: str | None = None
    # 상담/멘토링 전용 토스 상점(직접 계약, 2026-11-10 승인). 심리상담 단독
    # 결제(반성문·탄원서를 함께 고른 경우 포함)를 받는다. 키가 없으면 예전처럼
    # 기본 상점(TOSS_SECRET_KEY)으로 받는다.
    TOSS_COUNSELING_MID: str = "kcpeca9706"
    TOSS_COUNSELING_CLIENT_KEY: str | None = None
    TOSS_COUNSELING_SECRET_KEY: str | None = None

    # 직접 무통장입금(회사 통장, 2026-12). 세 값이 모두 있어야 결제 화면에
    # 「무통장입금」이 보인다. 입금 확인은 관리자 주문 화면의 「입금 확인」.
    BANK_DEPOSIT_BANK: str = ""
    BANK_DEPOSIT_ACCOUNT: str = ""
    BANK_DEPOSIT_HOLDER: str = ""
    # 신청일 포함 며칠 안에 입금해야 하는지(그날 23:59 KST까지). 지나면 자동 취소.
    BANK_DEPOSIT_DUE_DAYS: int = 3

    # 의견서 초안 생성 LLM. Gemini 우선; 미설정 시 dummy fallback.
    # "-latest" 별칭 사용 — 특정 버전(예: gemini-2.5-flash)을 못 박으면
    # Google 이 구버전을 신규 프로젝트에서 막을 때마다(404 NOT_FOUND) 수동
    # 갱신이 필요해진다(2026-09 실제 발생: "gemini-2.5-flash is no longer
    # available to new users"). latest 별칭은 Google 쪽에서 알아서 최신
    # 안정 버전으로 갱신해준다.
    GEMINI_API_KEY: str | None = None
    GEMINI_MODEL: str = "gemini-flash-latest"
    # (legacy) Anthropic 설정 — 현재 미사용. 추후 정리 예정.
    ANTHROPIC_API_KEY: str | None = None
    ANTHROPIC_MODEL: str = "claude-sonnet-4-20250514"

    SMTP_HOST: str | None = None
    SMTP_PORT: int = 587
    SMTP_USER: str | None = None
    SMTP_PASSWORD: str | None = None
    SMTP_FROM: str | None = None  # 미설정 시 SMTP_USER 사용
    STAFF_EMAIL: str | None = None

    # 프런트/백엔드 베이스 URL (소셜 OAuth callback 구성에 사용)
    FRONTEND_BASE_URL: str = "http://localhost:3000"
    BACKEND_BASE_URL: str = "http://localhost:8000"

    # 소셜 로그인 OAuth (B-flow: 백엔드 주도). 미설정 provider 는 자동 비활성.
    KAKAO_CLIENT_ID: str | None = None
    KAKAO_CLIENT_SECRET: str | None = None
    NAVER_CLIENT_ID: str | None = None
    NAVER_CLIENT_SECRET: str | None = None
    GOOGLE_CLIENT_ID: str | None = None
    GOOGLE_CLIENT_SECRET: str | None = None

    AWS_REGION: str | None = None
    AWS_ACCESS_KEY_ID: str | None = None
    AWS_SECRET_ACCESS_KEY: str | None = None
    AWS_S3_VIDEO_BUCKET: str | None = None
    CLOUDFRONT_DOMAIN: str | None = None
    STREAM_URL_EXPIRE_SECONDS: int = 3600

    # 결제 후 강의 수강 가능 기간(일) — 강의 상세 페이지 "배송 및 수강기간" 안내와 일치해야 함.
    ENROLLMENT_ACCESS_DAYS: int = 30

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()

# .env 에 JWT_SECRET_KEY 를 설정하지 않으면 이 기본값 그대로 배포될 수 있고,
# 그러면 소스 코드를 아는 누구나 유효한 로그인 토큰을 위조할 수 있다 —
# 예외를 던져 기동을 막지는 않되(로컬 개발 편의를 깨지 않기 위함), 로그로는
# 반드시 눈에 띄게 경고한다(2026-09, 버그 감사 중 발견).
if settings.JWT_SECRET_KEY == INSECURE_JWT_SECRET_DEFAULT:
    logger.warning(
        "JWT_SECRET_KEY가 기본값(%s)입니다 — 반드시 .env 에서 강력한 랜덤값으로 "
        "재설정하세요. 이 상태로는 누구나 로그인 토큰을 위조할 수 있습니다.",
        INSECURE_JWT_SECRET_DEFAULT,
    )
