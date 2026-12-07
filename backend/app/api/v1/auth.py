import secrets
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

import httpx
from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    HTTPException,
    Query,
    Request,
    Response,
    status,
)
from fastapi.responses import HTMLResponse, RedirectResponse
from jose import JWTError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.cookies import clear_auth_cookies, get_refresh_token, set_auth_cookies
from app.core.database import get_db
from app.core.deps import get_current_user
from app.core.email import send_account_info_email
from app.core.marketing import verify_unsubscribe
from app.core.rate_limit import client_ip, enforce_rate_limit
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_lookup_token,
    hash_password,
    verify_password,
)
from app.models.counseling import CounselingSurvey
from app.models.lawyer_partner import LawyerPartner, LawyerPartnerStatus
from app.models.user import User
from app.schemas.auth import (
    DeleteMeRequest,
    ForgotPasswordRequest,
    LoginRequest,
    ProfileUpdateRequest,
    ResetPasswordRequest,
    SignupRequest,
    SocialProvider,
    TokenResponse,
    UserResponse,
)

router = APIRouter(prefix="/auth", tags=["auth"])

PASSWORD_RESET_EXPIRE_MINUTES = 60


def _issue_tokens(user_id: int) -> TokenResponse:
    return TokenResponse(
        access_token=create_access_token(user_id),
        refresh_token=create_refresh_token(user_id),
    )


def _lookup_active_lawyer_partner_id(db: Session, code: str | None) -> int | None:
    """추천 코드 → 활성 파트너 id. /orders/lawyer-partners/verify 와 동일한
    정규화(strip+upper)·ACTIVE 체크. 코드가 없거나 무효해도 그냥 None —
    가입/로그인 자체를 막으면 안 되는 부가 기능이라 절대 에러를 내지 않는다."""
    if not code or not code.strip():
        return None
    partner = db.scalar(
        select(LawyerPartner).where(
            LawyerPartner.referral_code == code.strip().upper(),
            LawyerPartner.status == LawyerPartnerStatus.ACTIVE,
        )
    )
    return partner.id if partner else None


@router.post("/signup", response_model=UserResponse, status_code=status.HTTP_201_CREATED)
def signup(
    payload: SignupRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> User:
    enforce_rate_limit(f"signup:ip:{client_ip(request)}", max_attempts=5, window_seconds=3600)

    # 대소문자만 다른 아이디·이메일도 같은 것으로 본다 — 「Josaek」 과
    # 「josaek」 이 따로 생기면 손님이 어느 쪽인지 헷갈려 로그인을 못 한다.
    exists = db.scalar(
        select(User).where(
            (func.lower(User.username) == payload.username.lower())
            | (func.lower(User.email) == payload.email.lower())
        )
    )
    if exists:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="이미 사용 중인 아이디 또는 이메일입니다.",
        )

    user = User(
        username=payload.username,
        password_hash=hash_password(payload.password),
        email=payload.email,
        birth_date=payload.birth_date,
        lawyer_partner_id=_lookup_active_lawyer_partner_id(db, payload.lawyer_referral_code),
        marketing_consent=payload.marketing_consent,
        marketing_consent_at=datetime.now(timezone.utc),
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    set_auth_cookies(response, _issue_tokens(user.id))
    return user


@router.post("/login", response_model=UserResponse)
def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> User:
    enforce_rate_limit(f"login:ip:{client_ip(request)}", max_attempts=10, window_seconds=300)
    enforce_rate_limit(f"login:user:{payload.username.lower()}", max_attempts=5, window_seconds=300)

    user = _find_login_user(db, payload.username)
    if user is None or user.password_hash is None or not verify_password(
        payload.password, user.password_hash
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="아이디 또는 비밀번호가 올바르지 않습니다.",
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="비활성화된 계정입니다.",
        )
    # 처음 연결될 때만 저장(먼저 연결된 추천인을 덮어쓰지 않음) — 이미 연결된
    # 기존 회원이 매번 로그인할 때마다 조회가 더 늘어나지 않도록 먼저 확인.
    if user.lawyer_partner_id is None and payload.lawyer_referral_code:
        pid = _lookup_active_lawyer_partner_id(db, payload.lawyer_referral_code)
        if pid is not None:
            user.lawyer_partner_id = pid
            db.commit()
    set_auth_cookies(response, _issue_tokens(user.id))
    return user


@router.post("/refresh", status_code=status.HTTP_200_OK)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    invalid_token_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="유효하지 않은 리프레시 토큰입니다.",
    )
    refresh_token = get_refresh_token(request)
    if not refresh_token:
        raise invalid_token_exc
    try:
        decoded = decode_token(refresh_token, expected_type="refresh")
        user_id = int(decoded["sub"])
    except (JWTError, KeyError, ValueError):
        raise invalid_token_exc

    user = db.get(User, user_id)
    if user is None or not user.is_active:
        raise invalid_token_exc
    set_auth_cookies(response, _issue_tokens(user.id))
    return {"detail": "갱신되었습니다."}


@router.post("/logout", status_code=status.HTTP_200_OK)
def logout(response: Response) -> dict[str, str]:
    clear_auth_cookies(response)
    return {"detail": "로그아웃 되었습니다."}


def _find_login_user(db: Session, username: str) -> User | None:
    """아이디 로그인 대상 찾기. 대소문자를 구분하지 않는다(손님이 가입 때
    「Josaek」 으로 만들고 「josaek」 으로 치는 경우가 실제로 있었다 2026-12).
    정확히 같은 아이디(비밀번호 있는 계정)가 있으면 그걸, 없으면 대소문자만
    다른 비밀번호 계정을 고른다. 같은 철자의 소셜 계정(비밀번호 없음)이
    따로 있어도 아이디 로그인은 비밀번호 계정으로 간다."""
    exact = db.scalar(select(User).where(User.username == username))
    if exact is not None and exact.password_hash is not None:
        return exact
    candidates = db.scalars(
        select(User)
        .where(func.lower(User.username) == username.lower(), User.password_hash.is_not(None))
        .order_by(User.id)
    ).all()
    return candidates[0] if len(candidates) == 1 else None


def _active_users_by_email(db: Session, email: str) -> list[User]:
    return list(
        db.scalars(
            select(User)
            .where(func.lower(User.email) == email.strip().lower(), User.is_active.is_(True))
            .order_by(User.id)
        ).all()
    )


def _send_account_info(
    db: Session,
    background_tasks: BackgroundTasks,
    users: list[User],
    *,
    with_reset_link: bool,
) -> None:
    accounts: list[dict[str, str | None]] = []
    for user in users:
        reset_url = None
        if with_reset_link and user.social_provider is None:
            token = secrets.token_urlsafe(32)
            user.password_reset_token = hash_lookup_token(token)
            user.password_reset_expires_at = datetime.now(timezone.utc) + timedelta(
                minutes=PASSWORD_RESET_EXPIRE_MINUTES
            )
            reset_url = f"{settings.FRONTEND_BASE_URL}/reset-password?token={token}"
        accounts.append(
            {"username": user.username, "provider": user.social_provider, "reset_url": reset_url}
        )
    db.commit()
    background_tasks.add_task(
        send_account_info_email,
        to_email=users[0].email,
        accounts=accounts,
        login_url=f"{settings.FRONTEND_BASE_URL}/login",
    )


@router.post("/forgot-password", status_code=status.HTTP_200_OK)
def forgot_password(
    payload: ForgotPasswordRequest,
    background_tasks: BackgroundTasks,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """이메일이 실제로 가입돼 있는지 여부와 무관하게 항상 같은 응답을 준다
    (계정 존재 여부를 외부에 노출하지 않기 위한 표준적인 방어 — user
    enumeration 방지). 소셜 가입 계정은 비밀번호가 없어서, 재설정 링크 대신
    「카카오로 시작하기를 눌러 주세요」 같은 안내를 같은 메일에 담는다
    (예전엔 소셜 계정이면 아무 메일도 안 보내 손님이 메일이 안 온다고 했다)."""
    email_key = payload.email.lower()
    enforce_rate_limit(f"forgot-pw:ip:{client_ip(request)}", max_attempts=5, window_seconds=3600)
    enforce_rate_limit(f"forgot-pw:email:{email_key}", max_attempts=3, window_seconds=3600)

    users = _active_users_by_email(db, payload.email)
    if users:
        _send_account_info(db, background_tasks, users, with_reset_link=True)
    return {
        "detail": "입력하신 이메일로 비밀번호 재설정 링크를 보내드렸습니다. (가입된 이메일인 경우에만 발송됩니다)"
    }


@router.post("/find-username", status_code=status.HTTP_200_OK)
def find_username(
    payload: ForgotPasswordRequest,
    background_tasks: BackgroundTasks,
    request: Request,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    """아이디 찾기 — 가입 이메일로 아이디와 가입 방법(아이디/카카오/네이버/
    Google)을 메일로 보낸다. 화면에는 가입 여부를 보여주지 않는다(비밀번호
    찾기와 같은 이유)."""
    email_key = payload.email.lower()
    enforce_rate_limit(f"find-id:ip:{client_ip(request)}", max_attempts=5, window_seconds=3600)
    enforce_rate_limit(f"find-id:email:{email_key}", max_attempts=3, window_seconds=3600)

    users = _active_users_by_email(db, payload.email)
    if users:
        _send_account_info(db, background_tasks, users, with_reset_link=False)
    return {"detail": "입력하신 이메일로 아이디 안내 메일을 보내드렸습니다. (가입된 이메일인 경우에만 발송됩니다)"}


@router.post("/reset-password", status_code=status.HTTP_200_OK)
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)) -> dict[str, str]:
    user = db.scalar(
        select(User).where(User.password_reset_token == hash_lookup_token(payload.token))
    )
    if user is None or user.password_reset_expires_at is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="유효하지 않거나 만료된 링크입니다. 다시 요청해 주세요.",
        )
    expires_at = user.password_reset_expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="유효하지 않거나 만료된 링크입니다. 다시 요청해 주세요.",
        )
    user.password_hash = hash_password(payload.new_password)
    user.password_reset_token = None
    user.password_reset_expires_at = None
    db.commit()
    return {"detail": "비밀번호가 변경되었습니다. 새 비밀번호로 로그인해 주세요."}


@router.get("/me", response_model=UserResponse)
def me(current_user: User = Depends(get_current_user)) -> User:
    return current_user


@router.patch("/me", response_model=UserResponse)
def patch_me(
    payload: ProfileUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> User:
    """이메일 / 비밀번호 변경. 소셜 로그인 사용자는 비밀번호 변경 불가."""
    is_social = current_user.social_provider is not None

    # 1) 이메일 변경 — 서류 발송용 연락처일 뿐이라 인증 없이 바로 저장
    # (2026-10, 인증 메일이 스팸함에 들어가 혼란만 주던 이메일 인증 제거).
    if payload.email and payload.email != current_user.email:
        dup = db.scalar(
            select(User).where(
                func.lower(User.email) == payload.email.lower(), User.id != current_user.id
            )
        )
        if dup is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="이미 사용 중인 이메일입니다.",
            )
        current_user.email = payload.email

    if payload.marketing_consent is not None and payload.marketing_consent != current_user.marketing_consent:
        current_user.marketing_consent = payload.marketing_consent
        current_user.marketing_consent_at = datetime.now(timezone.utc)

    # 2) 비밀번호 변경
    if payload.new_password is not None:
        if is_social:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="소셜 로그인 계정은 비밀번호를 변경할 수 없습니다.",
            )
        if not payload.current_password:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="현재 비밀번호를 입력해 주세요.",
            )
        if current_user.password_hash is None or not verify_password(
            payload.current_password, current_user.password_hash
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="현재 비밀번호가 올바르지 않습니다.",
            )
        current_user.password_hash = hash_password(payload.new_password)

    db.commit()
    db.refresh(current_user)
    return current_user


@router.delete("/me", status_code=status.HTTP_200_OK)
def delete_me(
    payload: DeleteMeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, str]:
    """회원 탈퇴.

    개인정보처리방침 제2조에 따르면 "홈페이지 회원 가입 및 관리" 목적의
    개인정보(아이디·비밀번호·생년월일·이메일 등)는 탈퇴 시까지만 보유하고,
    "재화 또는 서비스 제공" 관련 기록(주문/결제/발급 서류)은 전자상거래법에
    따라 탈퇴 여부와 무관하게 5년간 보관 의무가 있다(계약/청약철회·대금결제·
    공급기록). 그래서 예전처럼 is_active=False 만 세우고 개인정보를 그대로
    남겨두면 안 되고, 반대로 User row 를 통째로 지우면 orders/issued_documents
    등 법정 보관 대상 기록까지 FK cascade 로 같이 날아간다.

    그래서 row 는 남기되(주문·발급서류의 FK 무결성 유지) 식별 가능한 개인정보
    필드만 지우는 "익명화" 방식을 쓴다 — 제6조의 "별도 보관"과 같은 취지.
    이미 발급된 수료증/의견서(recipient_name 등)는 문서 자체에 스냅샷으로
    저장돼 있어 법원 재확인 용도로 계속 유효하게 남는다. 심리상담 설문
    응답(자유서술, 가장 민감한 항목)은 거래기록 보관의무 대상이 아니므로
    본문만 삭제한다.
    """
    is_social = current_user.social_provider is not None
    if not is_social:
        if not payload.password:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="비밀번호 확인이 필요합니다.",
            )
        if current_user.password_hash is None or not verify_password(
            payload.password, current_user.password_hash
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="비밀번호가 올바르지 않습니다.",
            )

    anon_suffix = secrets.token_hex(4)
    current_user.username = f"deleted_{current_user.id}_{anon_suffix}"
    current_user.email = f"deleted_{current_user.id}_{anon_suffix}@withdrawn.kcpec.local"
    current_user.password_hash = None
    current_user.birth_date = None
    current_user.social_id = None
    current_user.password_reset_token = None
    current_user.password_reset_expires_at = None
    current_user.email_verify_token = None
    current_user.email_verify_expires_at = None
    current_user.is_verified = False
    current_user.is_active = False

    surveys = db.scalars(
        select(CounselingSurvey).where(CounselingSurvey.user_id == current_user.id)
    ).all()
    for survey in surveys:
        survey.responses = {"_redacted": "회원 탈퇴로 삭제된 응답입니다."}

    db.commit()
    return {"detail": "탈퇴가 완료되었습니다."}


# ---------- 소셜 로그인 (B-flow: 백엔드 주도) --------------------------------
# 인가 → 토큰 교환 → 프로필 조회 → find-or-create + JWT 발급 흐름.
# CORS 우회를 위해 callback 은 fragment(#) 로 토큰을 전달 (서버에 노출 X).


def _social_redirect_uri(provider: str) -> str:
    """provider 별 callback 절대 URL — 각 OAuth 콘솔에 정확히 동일하게 등록 필요."""
    return (
        f"{settings.BACKEND_BASE_URL}{settings.API_V1_PREFIX}"
        f"/auth/social/{provider}/callback"
    )


# Provider 별 OAuth 엔드포인트 + 프로필 파싱.
# (production 에서는 state CSRF 토큰 + nonce 검증을 추가해야 함 — 현재는 스캐폴딩.)
PROVIDER_CONFIG: dict[str, dict] = {
    "kakao": {
        "auth": "https://kauth.kakao.com/oauth/authorize",
        "token": "https://kauth.kakao.com/oauth/token",
        "user": "https://kapi.kakao.com/v2/user/me",
        "scope": "account_email,profile_nickname",
    },
    "naver": {
        "auth": "https://nid.naver.com/oauth2.0/authorize",
        "token": "https://nid.naver.com/oauth2.0/token",
        "user": "https://openapi.naver.com/v1/nid/me",
        "scope": "",
    },
    "google": {
        "auth": "https://accounts.google.com/o/oauth2/v2/auth",
        "token": "https://oauth2.googleapis.com/token",
        "user": "https://www.googleapis.com/oauth2/v2/userinfo",
        "scope": "openid email profile",
    },
}


def _provider_keys(provider: str) -> tuple[str | None, str | None]:
    if provider == "kakao":
        return settings.KAKAO_CLIENT_ID, settings.KAKAO_CLIENT_SECRET
    if provider == "naver":
        return settings.NAVER_CLIENT_ID, settings.NAVER_CLIENT_SECRET
    if provider == "google":
        return settings.GOOGLE_CLIENT_ID, settings.GOOGLE_CLIENT_SECRET
    return None, None


def _frontend_redirect(path: str, **params: str) -> RedirectResponse:
    qs = ("?" + urlencode(params)) if params else ""
    return RedirectResponse(
        url=f"{settings.FRONTEND_BASE_URL}{path}{qs}",
        status_code=status.HTTP_302_FOUND,
    )


def _unique_username_from(db: Session, email: str) -> str:
    base = email.split("@", 1)[0][:20] or "user"
    candidate = base
    n = 1
    while db.scalar(select(User).where(func.lower(User.username) == candidate.lower())):
        n += 1
        candidate = f"{base}{n}"
    return candidate


def _find_or_create_social_user(
    db: Session, provider: SocialProvider, provider_id: str, email: str
) -> User:
    # 1) 동일 (provider, provider_id) 존재 → 기존 유저 반환
    user = db.scalar(
        select(User).where(
            User.social_provider == provider,
            User.social_id == provider_id,
        )
    )
    if user is not None:
        if not user.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="비활성화된 계정입니다.",
            )
        return user

    # 2) 같은 이메일로 이미 가입된 계정(비밀번호 방식이든 다른 소셜이든)이
    # 있으면 그 계정으로 그대로 로그인시킨다. provider 로그인에 성공했다는
    # 것 자체가 이 이메일의 소유권을 이미 검증받았다는 뜻이므로, 새 계정을
    # 따로 만들거나 사용자에게 별도 "연결" 절차를 요구할 필요가 없다.
    # (예전엔 여기서 막고 "마이페이지에서 연결하라"고 안내했는데, 정작 그
    # 연결 기능이 없었고 — 기존 계정이 비밀번호 없는 소셜 전용 계정이면
    # "기존 방식으로 로그인" 자체가 불가능해 사용자가 영영 못 들어가는
    # 상황이었다. 2026-09 발견.)
    existing = db.scalar(
        select(User).where(func.lower(User.email) == email.lower()).order_by(User.id)
    )
    if existing is not None:
        if not existing.is_active:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="비활성화된 계정입니다.",
            )
        return existing

    # 3) 신규 생성 — 소셜 provider 가 이미 이메일을 검증했다고 보고 바로 인증완료 처리.
    new_user = User(
        username=_unique_username_from(db, email),
        password_hash=None,
        email=email,
        birth_date=None,
        social_provider=provider,
        social_id=provider_id,
        is_verified=True,
    )
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    return new_user


@router.get("/social/{provider}/login")
def social_login(provider: SocialProvider, request: Request) -> RedirectResponse:
    """provider OAuth 인가 페이지로 리다이렉트.
    환경변수 미설정이면 프론트 /login 으로 에러 안내와 함께 되돌림."""
    cfg = PROVIDER_CONFIG.get(provider)
    if cfg is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="지원하지 않는 provider")
    client_id, _ = _provider_keys(provider)
    if not client_id:
        return _frontend_redirect(
            "/login", social_error="not_configured", provider=provider
        )

    # 간단 state 토큰 — 콜백에서 검증할 수 있도록 cookie 로 함께 발급
    state = secrets.token_urlsafe(16)
    params = {
        "client_id": client_id,
        "redirect_uri": _social_redirect_uri(provider),
        "response_type": "code",
        "state": state,
    }
    if cfg.get("scope"):
        params["scope"] = cfg["scope"]

    response = RedirectResponse(
        url=f"{cfg['auth']}?{urlencode(params)}",
        status_code=status.HTTP_302_FOUND,
    )
    # secure flag 는 production HTTPS 환경에서만. 로컬 dev 호환을 위해 일단 미적용.
    response.set_cookie(
        key=f"oauth_state_{provider}",
        value=state,
        max_age=600,
        httponly=True,
        samesite="lax",
    )
    return response


def _exchange_token(
    provider: str, code: str, client_id: str, client_secret: str
) -> str:
    cfg = PROVIDER_CONFIG[provider]
    data = {
        "grant_type": "authorization_code",
        "client_id": client_id,
        "client_secret": client_secret,
        "code": code,
        "redirect_uri": _social_redirect_uri(provider),
    }
    res = httpx.post(cfg["token"], data=data, timeout=10.0)
    if res.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"{provider} 토큰 교환 실패: {res.text[:120]}",
        )
    body = res.json()
    access = body.get("access_token")
    if not access:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"{provider} access_token 누락",
        )
    return access


def _fetch_profile(provider: str, access_token: str) -> tuple[str, str, str]:
    """provider 사용자 프로필 조회 → (provider_id, email, name).
    이메일 권한이 없는 계정은 가입 거부.
    """
    cfg = PROVIDER_CONFIG[provider]
    res = httpx.get(
        cfg["user"],
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=10.0,
    )
    if res.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"{provider} 프로필 조회 실패",
        )
    data = res.json()

    if provider == "kakao":
        pid = str(data.get("id", ""))
        acc = data.get("kakao_account", {}) or {}
        email = acc.get("email") or ""
        prof = acc.get("profile", {}) or {}
        name = prof.get("nickname") or email.split("@", 1)[0]
    elif provider == "naver":
        # naver 응답: { resultcode, message, response: { id, email, name, ... } }
        r = data.get("response", {}) or {}
        pid = str(r.get("id", ""))
        email = r.get("email") or ""
        name = r.get("name") or r.get("nickname") or (
            email.split("@", 1)[0] if email else "naver_user"
        )
    else:  # google
        pid = str(data.get("id", ""))
        email = data.get("email") or ""
        name = data.get("name") or (email.split("@", 1)[0] if email else "google_user")

    if not pid or not email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"{provider} 프로필에서 id/이메일을 가져오지 못했습니다. "
                "이메일 제공 동의가 필요합니다."
            ),
        )
    return pid, email, name


@router.get("/social/{provider}/callback")
def social_callback(
    provider: SocialProvider,
    request: Request,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
    db: Session = Depends(get_db),
) -> RedirectResponse:
    """provider 콜백 — 토큰 교환 + 유저 find-or-create + httpOnly 쿠키 발급.

    예전엔 URL fragment(#access_token=...) 로 토큰을 SPA 에 넘겼는데, 그러면
    SPA 가 결국 JS 에서 읽을 수 있는 localStorage 에 저장하게 된다. 지금은
    redirect 응답 자체에 Set-Cookie 를 실어 보내 프런트는 쿠키가 이미 설정된
    채로 도착한다.
    """
    if error:
        return _frontend_redirect("/login", social_error=error, provider=provider)

    cfg = PROVIDER_CONFIG.get(provider)
    if cfg is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="지원하지 않는 provider")
    client_id, client_secret = _provider_keys(provider)
    if not client_id or not client_secret:
        return _frontend_redirect(
            "/login", social_error="not_configured", provider=provider
        )
    if not code:
        return _frontend_redirect("/login", social_error="missing_code", provider=provider)

    # state 검증 (cookie 와 일치해야 함)
    cookie_state = request.cookies.get(f"oauth_state_{provider}")
    if not state or not cookie_state or state != cookie_state:
        return _frontend_redirect(
            "/login", social_error="invalid_state", provider=provider
        )

    try:
        access = _exchange_token(provider, code, client_id, client_secret)
        pid, email, _name = _fetch_profile(provider, access)
        user = _find_or_create_social_user(db, provider, pid, email)
        # 프런트와 같은 origin 으로 서빙될 때만 이 쿠키가 보인다(별도 도메인이면
        # 그냥 안 읽히고 조용히 넘어감 — 소셜 가입은 추천 연결의 부가 경로라
        # 실패해도 로그인 자체에는 영향 없다).
        if user.lawyer_partner_id is None:
            ref_code = request.cookies.get("kcpec_lawyer_code")
            pid_lawyer = _lookup_active_lawyer_partner_id(db, ref_code)
            if pid_lawyer is not None:
                user.lawyer_partner_id = pid_lawyer
                db.commit()
    except HTTPException as exc:
        # JSON 을 브라우저에 그대로 노출하지 않고 프런트 /login 으로 친절하게 redirect.
        msg = exc.detail if isinstance(exc.detail, str) else "소셜 로그인에 실패했습니다."
        return _frontend_redirect(
            "/login", social_error="fail", provider=provider, social_message=msg
        )

    redirect = RedirectResponse(
        url=f"{settings.FRONTEND_BASE_URL}/social-callback",
        status_code=status.HTTP_302_FOUND,
    )
    set_auth_cookies(redirect, _issue_tokens(user.id))
    redirect.delete_cookie(f"oauth_state_{provider}")
    return redirect


# 예전엔 여기 POST /social 이 있었다 — payload 로 받은 provider/provider_id/
# email 을 실제 소셜 provider 에 검증 한 번도 안 하고 그대로 _find_or_create_
# social_user 에 넘겨 JWT 를 발급해줬다. _find_or_create_social_user 의
# "동일 이메일 기존 계정이면 그대로 로그인" 로직은 콜백 플로우(위 함수, 실제
# provider 토큰 교환을 거친 뒤에만 호출됨)에서는 안전하지만, 이 엔드포인트는
# 인증 없이 누구나 임의 이메일을 자칭해 그 계정의 토큰을 그대로 받아갈 수
# 있는 계정 탈취 구멍이었다 — 프론트엔드 어디서도 호출하지 않는 죽은
# 엔드포인트였고 실제 provider 검증 없이는 안전하게 만들 방법이 없어 완전히
# 제거함(2026-09, 버그 감사 중 발견).



# ---------- 광고성 메일 수신거부 ------------------------------------------------
# 메일 속 링크(GET)는 확인 버튼만 있는 화면을 보여주고, 실제 거부는 그 버튼의
# POST 에서 처리한다 — 메일 보안 필터가 링크를 미리 열어보는 것만으로 거부
# 처리되는 걸 막기 위함(이메일 인증 링크가 같은 이유로 소모됐던 전례).

def _unsubscribe_page(body: str) -> HTMLResponse:
    return HTMLResponse(f"""<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>수신거부 | KCPEC</title>
<style>body{{margin:0;font-family:-apple-system,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;background:#f1f5f9;color:#0f172a}}
.c{{max-width:420px;margin:12vh auto;background:#fff;border-radius:16px;padding:32px 28px;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.08)}}
h1{{font-size:20px;margin:0 0 12px}}p{{color:#475569;font-size:14px;line-height:1.6}}
button{{margin-top:20px;background:#0f172a;color:#fff;border:0;border-radius:999px;padding:12px 28px;font-size:14px;font-weight:700;cursor:pointer}}
a{{color:#2563eb;font-size:13px}}</style></head><body><div class="c">{body}</div></body></html>""")


@router.get("/marketing/unsubscribe", response_class=HTMLResponse)
def marketing_unsubscribe_page(u: int = Query(...), t: str = Query(...)) -> HTMLResponse:
    if not verify_unsubscribe(u, t):
        return _unsubscribe_page("<h1>잘못된 링크입니다</h1><p>메일에 있는 링크를 다시 확인해 주세요.</p>")
    return _unsubscribe_page(
        f"""<h1>혜택·안내 메일 수신거부</h1>
<p>앞으로 한국범죄예방교육센터의 혜택·안내 메일을 받지 않으시겠어요?<br>
수료증 등 서비스 이용에 필요한 메일은 계속 발송됩니다.</p>
<form method="post"><input type="hidden" name="u" value="{u}"><input type="hidden" name="t" value="{t}">
<button type="submit">수신거부하기</button></form>"""
    )


@router.post("/marketing/unsubscribe", response_class=HTMLResponse)
async def marketing_unsubscribe(request: Request, db: Session = Depends(get_db)) -> HTMLResponse:
    form = await request.form()
    try:
        user_id = int(str(form.get("u", "")))
    except ValueError:
        user_id = 0
    if not user_id or not verify_unsubscribe(user_id, str(form.get("t", ""))):
        return _unsubscribe_page("<h1>잘못된 링크입니다</h1><p>메일에 있는 링크를 다시 확인해 주세요.</p>")
    user = db.get(User, user_id)
    if user is not None and user.marketing_consent is not False:
        user.marketing_consent = False
        user.marketing_consent_at = datetime.now(timezone.utc)
        db.commit()
    return _unsubscribe_page(
        """<h1>수신거부가 완료되었습니다</h1>
<p>앞으로 혜택·안내 메일을 보내드리지 않습니다.<br>마이페이지에서 언제든 다시 받도록 바꾸실 수 있어요.</p>
<p><a href="/">한국범죄예방교육센터 홈으로</a></p>"""
    )
