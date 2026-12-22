"""회원 탈퇴(익명화) 공용 로직.

본인 탈퇴(DELETE /auth/me)와 관리자 탈퇴 처리(POST /admin/users/{id}/withdraw)가
같은 규칙을 쓰도록 한곳에 둔다.

개인정보처리방침 제2조에 따르면 "홈페이지 회원 가입 및 관리" 목적의
개인정보(아이디·비밀번호·생년월일·이메일 등)는 탈퇴 시까지만 보유하고,
"재화 또는 서비스 제공" 관련 기록(주문/결제/발급 서류)은 전자상거래법에
따라 탈퇴 여부와 무관하게 5년간 보관 의무가 있다(계약/청약철회·대금결제·
공급기록). User row 를 통째로 지우면 orders/issued_documents 등 법정 보관
대상 기록까지 FK cascade 로 같이 날아가므로, row 는 남기되 로그인·식별용
개인정보 필드만 지우는 "익명화" 방식을 쓴다 — 제6조의 "별도 보관"과 같은 취지.

이름·연락처도 지운다(2026-12). 탈퇴를 요청하는 사람은 개인정보 삭제를
바라는 것이고, 새 사이트 가입자는 애초에 이름·연락처를 받지 않아 주문
기록만 남는 것과 맞춘다. 결제 당사자 확인이 필요하면 주문(금액·일시·주문
번호)과 토스 결제 내역으로 한다. 이미 발급된 수료증/의견서(recipient_name
등)는 문서 자체에 스냅샷으로 남는다. 심리상담 설문 응답(자유서술, 가장
민감한 항목)은 거래기록 보관의무 대상이 아니므로 본문만 삭제한다.
"""

import secrets

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.counseling import CounselingSurvey
from app.models.user import User


def anonymize_user(db: Session, user: User) -> None:
    """탈퇴 처리. commit 은 호출한 쪽에서 한다."""
    anon_suffix = secrets.token_hex(4)
    user.username = f"deleted_{user.id}_{anon_suffix}"
    user.email = f"deleted_{user.id}_{anon_suffix}@withdrawn.kcpec.local"
    user.password_hash = None
    user.name = None
    user.phone = None
    user.birth_date = None
    user.social_id = None
    user.password_reset_token = None
    user.password_reset_expires_at = None
    user.email_verify_token = None
    user.email_verify_expires_at = None
    user.is_verified = False
    user.is_active = False

    surveys = db.scalars(
        select(CounselingSurvey).where(CounselingSurvey.user_id == user.id)
    ).all()
    for survey in surveys:
        survey.responses = {"_redacted": "회원 탈퇴로 삭제된 응답입니다."}

    # 1:1 문의 첨부 사진도 지운다(2026-12). 신분증·계좌 등이 찍혀 있을 수 있는
    # 개인정보라 문의 글(거래기록 아님)과 달리 남겨둘 이유가 없다.
    from app.api.v1.post_images import delete_post_image_files
    from app.models.community import Post

    post_ids = list(db.scalars(select(Post.id).where(Post.user_id == user.id)).all())
    delete_post_image_files(db, post_ids)
