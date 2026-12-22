import secrets
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Literal

import httpx

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import and_, delete, func, or_, select
from sqlalchemy.orm import Session, selectinload

from app.core.account import anonymize_user
from app.core.admin import require_admin
from app.core.cert_sequence import reserve_next_sequence
from app.core.config import settings
from app.core.toss import secret_key_for_mid
from app.core.database import get_db
from app.core.document_generator import fill_counseling_template, fill_phone_counseling_template
from app.core.email import (
    send_final_to_user,
    send_lawyer_partner_portal,
    send_qna_reply_notification,
)
from app.core.gemini_client import (
    generate_counseling_draft,
    generate_phone_counseling_draft,
    is_content_blocked_draft,
    is_dummy_draft,
    is_narrative_omitted_draft,
    is_transient_overload_draft,
)
from app.core.health import run_all_checks
from app.core.pdf import (
    PDF_DIR,
    build_issue_number,
    cert_course_code,
    convert_office_to_pdf,
    export_certificate_pptx,
    export_pledge_pptx,
)
from app.core.storage import issue_stream_url
from app.models.community import Notice, Post
from app.models.counseling import CounselingStatus, CounselingSurvey
from app.models.course import Course, CourseCategory
from app.models.document import IssuedDocument, IssuedDocumentStatus, IssuedDocumentType
from app.models.enrollment import Enrollment
from app.models.faq import Faq
from app.models.lawyer_partner import (
    LawyerPartner,
    LawyerPartnerStatus,
    generate_portal_token,
    generate_referral_code,
)
from app.models.lecture import Lecture
from app.models.order import Order, OrderStatus, PaymentMethod
from app.models.quiz import Quiz, QuizOption, QuizQuestion
from app.models.user import User
from app.schemas.admin import (
    AdminIssuedDocumentRow,
    AdminIssuedDocumentsResponse,
    AdminIssuedDocumentSummary,
    AdminOrderBundleSibling,
    AdminOrderRow,
    AdminOrdersResponse,
    AdminStats,
    AdminTodoCounts,
    AdminSurveyCallNotesUpdate,
    AdminSurveyDetail,
    AdminSurveyRow,
    AdminUser,
    AdminUserEnrollmentRow,
    AdminUsersResponse,
    LectureProgressDetail,
    CourseCreate,
    CourseEnrollmentCount,
    CoursePatch,
    LectureCreate,
    LectureFull,
    LecturePatch,
    AdminActivity,
    AdminTopCourse,
    AdminUserBrief,
    HealthResponse,
    NoticePatch,
    OkResponse,
    PostPatch,
    QuizRead,
    QuizSet,
    SalesStats,
    SalesStatsByCourse,
    SalesStatsByPayment,
    SalesStatsDaily,
    SalesStatsHourly,
    SalesStatsMonthly,
    VisitorStats,
    VisitorStatsDaily,
)
from app.schemas.community import NoticeDetail, PostAdminReply, PostDetail
from app.schemas.course import CourseDetail, CourseListItem, LectureItem, StreamUrlResponse
from app.schemas.document import (
    AdminCertificateCorrection,
    AdminCertificateExportRequest,
    DocumentResponse,
)
from app.schemas.faq import FaqCreate, FaqPatch, FaqRead
from app.schemas.lawyer_partner import (
    AdminLawyerPartnerRow,
    LawyerPartnerCreate,
    LawyerPartnerPatch,
)

router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(require_admin)])

FINALS_DIR = Path(__file__).resolve().parents[3] / "static" / "finals"
EXPORTS_DIR = Path(__file__).resolve().parents[3] / "static" / "exports"

# counseling_purchase.py TITLE_BY_TYPE["phone"] 과 동일한 문자열 — 순환
# 임포트 방지로 각자 보유(legal_letters.py _safe_filename_part 와 동일한
# 이유). 전화 심화상담만 전용 양식/프롬프트를 쓰기 위한 판별 키(2026-10).
PHONE_COUNSELING_TITLE = "전화 심화상담"
DRAFTS_DIR = Path(__file__).resolve().parents[3] / "static" / "drafts"


def _draft_narrative_omitted(ai_draft_url: str | None) -> bool:
    """저장된 초안 파일에 '사건 경위 제외 생성' 표시가 있는지."""
    if not ai_draft_url:
        return False
    path = DRAFTS_DIR / Path(ai_draft_url).name
    try:
        return is_narrative_omitted_draft(path.read_text(encoding="utf-8"))
    except OSError:
        return False


def _now() -> datetime:
    return datetime.now(timezone.utc)


# 통계 "오늘/이번달" 등 날짜 경계는 반드시 한국 시간(KST) 기준이어야 한다.
# UTC 기준으로 자정을 나누면 KST 00:00~09:00 사이에 발생한 주문/가입이
# UTC 날짜로는 "전날"에 걸쳐, 대시보드에서 그 시간대 주문이 "어제" 통계로
# 잡히는 문제가 있었다(2026-09, 실사용 중 발견 — 오전에 결제한 주문이
# 어제 날짜 매출로 표시됨).
KST = timezone(timedelta(hours=9))


def _kst_today() -> date:
    return datetime.now(KST).date()


def _kst_day_start(d: date) -> datetime:
    """해당 KST 날짜의 00:00 을 tz-aware datetime 으로. DB 컬럼(UTC 저장)과
    비교해도 실제 시각 기준으로 정확히 비교되므로 그대로 쓰면 된다."""
    return datetime.combine(d, time.min, tzinfo=KST)


def _row_from_order(
    o: Order, user: User, course: Course, lawyer_partner: LawyerPartner | None = None
) -> AdminOrderRow:
    return AdminOrderRow(
        id=o.id,
        user_id=user.id,
        username=user.username,
        name=user.name,
        email=user.email,
        course_title=course.title,
        amount=o.amount,
        course_price=o.list_price if o.list_price is not None else course.price,
        payment_method=o.payment_method,
        status=o.status,
        created_at=o.created_at,
        bundle_id=o.bundle_id,
        is_virtual_account=(
            o.payment_method == PaymentMethod.BANK_TRANSFER and bool(o.toss_payment_key)
        ),
        lawyer_partner_name=(
            f"{lawyer_partner.law_firm_name} {lawyer_partner.lawyer_name}"
            if lawyer_partner
            else None
        ),
    )


# ---------- users -------------------------------------------------------------


_USER_SORT_MAP = {
    "created_at_desc": (User.created_at, True),
    "created_at_asc": (User.created_at, False),
    "username_asc": (User.username, False),
    "username_desc": (User.username, True),
    "name_asc": (User.name, False),
    "name_desc": (User.name, True),
}


@router.get("/users", response_model=AdminUsersResponse)
def list_users(
    page: int = Query(default=1, ge=1),
    size: int = Query(default=20, ge=1, le=200),
    course_id: int | None = Query(default=None),
    search: str | None = Query(default=None, max_length=100),
    sort: str = Query(default="created_at_desc"),
    # 전체 | 탈퇴한 사람(withdrawn) | 기존 사이트 가입자(legacy) | 신규 사이트
    # 가입자(new) — 서로 배타적 파티션은 아니다(탈퇴+구회원이 동시에 참일
    # 수 있음), 관리자가 그때그때 보고 싶은 축 하나를 고르는 용도.
    member_type: Literal["withdrawn", "legacy", "new"] | None = Query(default=None),
    db: Session = Depends(get_db),
) -> AdminUsersResponse:
    # course_id 가 오면 해당 강의를 수강 등록한 사용자만 필터링 (사이드바 "강의별
    # 수강생" 클릭). user_id+course_id 에 unique constraint 가 있어 join 해도
    # row 가 중복되지 않는다.
    # 결제 횟수/누적 결제금액 순 정렬을 페이지네이션 전에 적용하려면 집계를
    # 서브쿼리로 미리 만들어 outer join 해야 한다(원래는 현재 페이지 유저에
    # 대해서만 별도 조회했는데, 그러면 이 두 기준으로 전체 정렬이 불가능함).
    enroll_agg = (
        select(Enrollment.user_id, func.count(Enrollment.id).label("cnt"))
        .group_by(Enrollment.user_id)
        .subquery()
    )
    pay_agg = (
        select(
            Order.user_id,
            func.count(Order.id).label("cnt"),
            func.coalesce(func.sum(Order.amount), 0).label("total"),
        )
        .where(Order.status == OrderStatus.PAID)
        .group_by(Order.user_id)
        .subquery()
    )

    user_query = select(User).outerjoin(enroll_agg, enroll_agg.c.user_id == User.id).outerjoin(
        pay_agg, pay_agg.c.user_id == User.id
    )
    count_query = select(func.count(User.id))
    if course_id is not None:
        user_query = user_query.join(Enrollment, Enrollment.user_id == User.id).where(
            Enrollment.course_id == course_id
        )
        count_query = count_query.join(
            Enrollment, Enrollment.user_id == User.id
        ).where(Enrollment.course_id == course_id)
    if search:
        like = f"%{search.strip()}%"
        term = or_(User.username.ilike(like), User.email.ilike(like), User.name.ilike(like))
        user_query = user_query.where(term)
        count_query = count_query.where(term)

    if member_type == "withdrawn":
        user_query = user_query.where(User.is_active.is_(False))
        count_query = count_query.where(User.is_active.is_(False))
    elif member_type == "legacy":
        user_query = user_query.where(User.is_legacy_member.is_(True))
        count_query = count_query.where(User.is_legacy_member.is_(True))
    elif member_type == "new":
        user_query = user_query.where(User.is_legacy_member.is_(False))
        count_query = count_query.where(User.is_legacy_member.is_(False))

    if sort in ("payment_desc", "payment_asc"):
        col = func.coalesce(pay_agg.c.total, 0)
        order_clause = col.desc() if sort == "payment_desc" else col.asc()
    elif sort in ("enrollment_desc", "enrollment_asc"):
        col = func.coalesce(enroll_agg.c.cnt, 0)
        order_clause = col.desc() if sort == "enrollment_desc" else col.asc()
    else:
        col, desc = _USER_SORT_MAP.get(sort, _USER_SORT_MAP["created_at_desc"])
        order_clause = col.desc() if desc else col.asc()

    total = db.scalar(count_query) or 0
    items = list(
        db.scalars(
            user_query.order_by(order_clause, User.id.desc())
            .offset((page - 1) * size)
            .limit(size)
        ).all()
    )
    if not items:
        return AdminUsersResponse(items=[], total=total, page=page, size=size)

    user_ids = [u.id for u in items]

    enroll_counts: dict[int, int] = dict(
        db.execute(
            select(Enrollment.user_id, func.count(Enrollment.id))
            .where(Enrollment.user_id.in_(user_ids))
            .group_by(Enrollment.user_id)
        ).all()
    )
    pay_rows = db.execute(
        select(
            Order.user_id,
            func.count(Order.id),
            func.coalesce(func.sum(Order.amount), 0),
        )
        .where(Order.user_id.in_(user_ids), Order.status == OrderStatus.PAID)
        .group_by(Order.user_id)
    ).all()
    pay_counts: dict[int, int] = {uid: cnt for uid, cnt, _ in pay_rows}
    pay_amounts: dict[int, int] = {uid: amt for uid, _, amt in pay_rows}

    out: list[AdminUser] = []
    for u in items:
        out.append(
            AdminUser(
                id=u.id,
                username=u.username,
                email=u.email,
                name=u.name,
                phone=u.phone,
                birth_date=u.birth_date,
                is_active=u.is_active,
                is_admin=u.is_admin,
                is_legacy_member=u.is_legacy_member,
                created_at=u.created_at,
                enrollment_count=enroll_counts.get(u.id, 0),
                payment_count=pay_counts.get(u.id, 0),
                total_payment=pay_amounts.get(u.id, 0),
            )
        )
    return AdminUsersResponse(items=out, total=total, page=page, size=size)


@router.get("/users/{user_id}", response_model=AdminUser)
def get_admin_user(user_id: int, db: Session = Depends(get_db)) -> AdminUser:
    """주문 목록 등에서 고객명 클릭 시 사용자 상세 모달로 바로 이동하기
    위한 단건 조회(2026-09) — list_users 의 집계 로직을 한 명분만 계산."""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="사용자를 찾을 수 없습니다.")
    enrollment_count = db.scalar(
        select(func.count(Enrollment.id)).where(Enrollment.user_id == user_id)
    ) or 0
    pay_count, pay_amount = db.execute(
        select(func.count(Order.id), func.coalesce(func.sum(Order.amount), 0)).where(
            Order.user_id == user_id, Order.status == OrderStatus.PAID
        )
    ).one()
    return AdminUser(
        id=user.id,
        username=user.username,
        email=user.email,
        name=user.name,
        phone=user.phone,
        birth_date=user.birth_date,
        is_active=user.is_active,
        is_admin=user.is_admin,
        is_legacy_member=user.is_legacy_member,
        created_at=user.created_at,
        enrollment_count=enrollment_count,
        payment_count=pay_count,
        total_payment=pay_amount,
    )


@router.post("/users/{user_id}/withdraw", response_model=AdminUser)
def admin_withdraw_user(user_id: int, db: Session = Depends(get_db)) -> AdminUser:
    """관리자 탈퇴 처리(2026-12) — 고객이 전화·메일로 탈퇴를 요청했는데
    직접 못 하는 경우(구회원은 대부분 비밀번호가 없어 마이페이지 탈퇴가
    막힘)용. 본인 탈퇴와 같은 익명화 규칙을 쓴다. 결제·발급 기록은 남는다."""
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="사용자를 찾을 수 없습니다.")
    if user.is_admin:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="관리자 계정은 탈퇴 처리할 수 없습니다.")
    if not user.is_active:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="이미 탈퇴한 회원입니다.")
    anonymize_user(db, user)
    db.commit()
    return get_admin_user(user_id, db)


@router.get("/users/{user_id}/enrollments", response_model=list[AdminUserEnrollmentRow])
def admin_user_enrollments(
    user_id: int, db: Session = Depends(get_db)
) -> list[AdminUserEnrollmentRow]:
    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="사용자를 찾을 수 없습니다.")

    enrollments = list(
        db.scalars(
            select(Enrollment)
            .where(Enrollment.user_id == user_id)
            .options(selectinload(Enrollment.progresses))
            .order_by(Enrollment.enrolled_at.desc())
        ).all()
    )
    if not enrollments:
        return []

    course_ids = [e.course_id for e in enrollments]
    courses_map = {
        c.id: c
        for c in db.scalars(
            select(Course)
            .where(Course.id.in_(course_ids))
            .options(selectinload(Course.lectures))
        ).all()
    }

    # 각 enrollment 별 퀴즈 합격 여부
    quiz_pass_rows = db.execute(
        select(Enrollment.id, func.count(Quiz.id))
        .join(Course, Course.id == Enrollment.course_id)
        .join(Quiz, Quiz.course_id == Course.id, isouter=True)
        .where(Enrollment.user_id == user_id)
        .group_by(Enrollment.id)
    ).all()
    has_quiz_map = {eid: cnt > 0 for (eid, cnt) in quiz_pass_rows}

    from app.models.quiz import QuizAttempt as _QA  # 지역 import 로 위 import 충돌 회피
    pass_rows = db.execute(
        select(_QA.enrollment_id)
        .where(
            _QA.enrollment_id.in_([e.id for e in enrollments]),
            _QA.is_passed.is_(True),
        )
        .distinct()
    ).all()
    passed_set = {eid for (eid,) in pass_rows}

    # 발급된 수료증/의견서 — 강의(course_id) 별 최신 1건. IssuedDocument 는
    # course_id 가 아니라 order_id 로만 연결돼 있어 Order 를 거쳐 조인한다.
    doc_by_course: dict[int, IssuedDocument] = {}
    doc_rows = db.execute(
        select(IssuedDocument, Order.course_id)
        .join(Order, Order.id == IssuedDocument.order_id)
        # 수용자용 주문(구속수용자 교육)의 수료증은 수용자 명의라 이 회원 본인
        # 수강 기록에 섞이면 안 된다 — 같은 강의를 본인용으로도 산 보호자에게
        # 수용자 수료증이 본인 것처럼 보였다(2026-10).
        .where(
            Order.user_id == user_id,
            Order.course_id.in_(course_ids),
            Order.detention_inmate.is_(False),
        )
        .order_by(IssuedDocument.id.desc())
    ).all()
    for doc, cid in doc_rows:
        doc_by_course.setdefault(cid, doc)

    # 심리상담은 퀴즈 개념이 없는 대신 설문(CounselingSurvey) 제출 여부가
    # 그 자리를 대신한다 — course_id 별 최신 1건(Order 를 거쳐 조인).
    survey_by_course: dict[int, CounselingSurvey] = {}
    survey_rows = db.execute(
        select(CounselingSurvey, Order.course_id)
        .join(Order, Order.id == CounselingSurvey.order_id)
        .where(Order.user_id == user_id, Order.course_id.in_(course_ids))
        .order_by(CounselingSurvey.id.desc())
    ).all()
    for survey, cid in survey_rows:
        survey_by_course.setdefault(cid, survey)

    out: list[AdminUserEnrollmentRow] = []
    for e in enrollments:
        course = courses_map.get(e.course_id)
        if course is None:
            continue
        # 진도율 재계산 (course.lectures + e.progresses)
        active_lectures = sorted(
            [lec for lec in course.lectures if lec.is_active],
            key=lambda lec: (lec.order_index, lec.id),
        )
        progress_by_lecture = {p.lecture_id: p for p in e.progresses}
        if not active_lectures:
            pct = 0
        else:
            completed = sum(
                1
                for lec in active_lectures
                if (p := progress_by_lecture.get(lec.id)) is not None and p.is_completed
            )
            pct = int(round(completed * 100 / len(active_lectures)))

        lecture_rows: list[LectureProgressDetail] = []
        for lec in active_lectures:
            p = progress_by_lecture.get(lec.id)
            watched = p.watched_seconds if p is not None else 0
            duration = lec.duration_seconds or 0
            if duration > 0:
                lec_pct = min(100, int(round(watched * 100 / duration)))
            else:
                lec_pct = 100 if (p is not None and p.is_completed) else 0
            lecture_rows.append(
                LectureProgressDetail(
                    lecture_id=lec.id,
                    lecture_title=lec.title,
                    order_index=lec.order_index,
                    watched_seconds=watched,
                    duration_seconds=duration,
                    progress_pct=lec_pct,
                    is_completed=bool(p is not None and p.is_completed),
                )
            )

        # 퀴즈가 없으면 quiz_passed=True 로 취급(수료 조건에 영향 없음) —
        # 단 이건 내부 수료 판정용 값이라, 화면에 그대로 쓰면 퀴즈가 아예
        # 없는 과정(심리상담 등)도 "퀴즈 통과"로 잘못 보인다(2026-09, 관리자
        # 페이지에서 발견). has_quiz 를 같이 내려줘서 프론트가 퀴즈 자체가
        # 없는 경우를 구분해 다르게 표시할 수 있게 한다.
        has_quiz = has_quiz_map.get(e.id, False)
        quiz_passed = True if not has_quiz else (e.id in passed_set)
        doc = doc_by_course.get(course.id)
        survey = survey_by_course.get(course.id)
        out.append(
            AdminUserEnrollmentRow(
                enrollment_id=e.id,
                course_id=course.id,
                course_title=course.title,
                category=course.category,
                overall_progress_pct=pct,
                is_completed=e.is_completed,
                quiz_passed=quiz_passed,
                has_quiz=has_quiz,
                survey_status=survey.status if survey else None,
                expires_at=e.expires_at,
                lectures=lecture_rows,
                document=(
                    AdminIssuedDocumentSummary(
                        id=doc.id,
                        document_type=doc.document_type,
                        issue_number=doc.issue_number,
                        status=doc.status,
                        issued_at=doc.issued_at,
                        downloaded_at=doc.downloaded_at,
                        pdf_url=doc.pdf_url,
                        pledge_pdf_url=doc.pledge_pdf_url,
                    )
                    if doc is not None
                    else None
                ),
            )
        )
    return out


@router.post("/enrollments/{enrollment_id}/extend-access", response_model=AdminUserEnrollmentRow)
def extend_enrollment_access(enrollment_id: int, db: Session = Depends(get_db)):
    """수강기간(expires_at) 을 지금부터 ENROLLMENT_ACCESS_DAYS 일 뒤로 재설정.

    기간 만료로 강의를 못 보게 된 사용자의 문의 응대용 — 고객센터에서
    수동으로 연장해줄 수 있는 유일한 경로.
    """
    enrollment = db.get(Enrollment, enrollment_id)
    if enrollment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="수강 등록을 찾을 수 없습니다.")
    # expires_at 이 이미 None(레거시, 기간 무제한)이면 그대로 둔다 — 무조건
    # "지금부터 30일" 로 재설정하면 오히려 무제한이던 수강권을 30일짜리로
    # 깎아버리는 역효과가 났었다(2026-09, 버그 감사 중 발견).
    if enrollment.expires_at is not None:
        enrollment.expires_at = _now() + timedelta(days=settings.ENROLLMENT_ACCESS_DAYS)
        db.commit()

    # 응답은 admin_user_enrollments 와 동일한 형태로 재사용을 위해 재조회.
    rows = admin_user_enrollments(enrollment.user_id, db)
    row = next((r for r in rows if r.enrollment_id == enrollment_id), None)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="수강 등록을 찾을 수 없습니다.")
    return row


# ---------- courses -----------------------------------------------------------


@router.post("/courses", response_model=CourseListItem, status_code=status.HTTP_201_CREATED)
def create_course(payload: CourseCreate, db: Session = Depends(get_db)) -> Course:
    if payload.original_price is not None and payload.original_price <= payload.price:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail="정가(할인 전)는 판매가보다 커야 합니다.",
        )
    course = Course(
        title=payload.title,
        description=payload.description,
        category=payload.category,
        price=payload.price,
        original_price=payload.original_price,
        thumbnail_url=payload.thumbnail_url,
        min_progress_pct=payload.min_progress_pct,
        quiz_pass_score=payload.quiz_pass_score,
        is_active=True,
    )
    db.add(course)
    db.commit()
    db.refresh(course)
    return course


@router.patch("/courses/{course_id}", response_model=CourseDetail)
def patch_course(
    course_id: int, payload: CoursePatch, db: Session = Depends(get_db)
) -> CourseDetail:
    course = db.scalar(
        select(Course).where(Course.id == course_id).options(selectinload(Course.lectures))
    )
    if course is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="강의를 찾을 수 없습니다.")

    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(course, field, value)
    if course.original_price is not None and course.original_price <= (course.price or 0):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail="정가(할인 전)는 판매가보다 커야 합니다.",
        )
    db.commit()
    db.refresh(course)
    return CourseDetail(
        id=course.id,
        title=course.title,
        category=course.category,
        thumbnail_url=course.thumbnail_url,
        price=course.price,
        original_price=course.original_price,
        is_active=course.is_active,
        description=course.description,
        min_progress_pct=course.min_progress_pct,
        quiz_pass_score=course.quiz_pass_score,
        lectures=[LectureItem.model_validate(l) for l in course.lectures if l.is_active],
    )


@router.post(
    "/courses/{course_id}/lectures",
    response_model=LectureItem,
    status_code=status.HTTP_201_CREATED,
)
def add_lecture(
    course_id: int, payload: LectureCreate, db: Session = Depends(get_db)
) -> Lecture:
    course = db.get(Course, course_id)
    if course is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="강의를 찾을 수 없습니다.")
    # order_index 는 자동 할당: 현재 최댓값 + 1. 예전엔 "현재 lecture 수 + 1"
    # 이었는데, 중간 차시를 삭제(hard delete, 재정렬 없음)한 뒤 새로 추가하면
    # 남은 차시 중 하나와 order_index 가 그대로 충돌했다 — 예: 1,2,3 중 2번을
    # 지우면 1,3 만 남는데 개수(2)+1=3 이 이미 있는 값과 겹침. 이 order_index
    # 는 "다음 차시"/순차 잠금 해제 로직이 그대로 정렬 기준으로 쓰므로 충돌 시
    # 순서가 불안정해진다(2026-09, 버그 감사 중 발견).
    # 페이로드의 값은 무시 (어드민 UI 가 더 이상 보내지 않음).
    max_order = db.scalar(
        select(func.max(Lecture.order_index)).where(Lecture.course_id == course.id)
    )
    lecture = Lecture(
        course_id=course.id,
        title=payload.title,
        order_index=(max_order if max_order is not None else -1) + 1,
        video_url=payload.video_url,
        duration_seconds=payload.duration_seconds,
        is_active=True,
    )
    db.add(lecture)
    db.commit()
    db.refresh(lecture)
    return lecture


@router.get("/courses/{course_id}/lectures", response_model=list[LectureFull])
def list_course_lectures(course_id: int, db: Session = Depends(get_db)) -> list[Lecture]:
    course = db.get(Course, course_id)
    if course is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="강의를 찾을 수 없습니다.")
    return list(
        db.scalars(
            select(Lecture)
            .where(Lecture.course_id == course_id)
            .order_by(Lecture.order_index, Lecture.id)
        ).all()
    )


@router.patch("/lectures/{lecture_id}", response_model=LectureFull)
def patch_lecture(
    lecture_id: int, payload: LecturePatch, db: Session = Depends(get_db)
) -> Lecture:
    lecture = db.get(Lecture, lecture_id)
    if lecture is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="영상을 찾을 수 없습니다.")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(lecture, field, value)
    db.commit()
    db.refresh(lecture)
    return lecture


@router.get("/lectures/{lecture_id}/stream-url", response_model=StreamUrlResponse)
def admin_get_stream_url(lecture_id: int, db: Session = Depends(get_db)) -> StreamUrlResponse:
    """관리자 전용 재생 URL 조회 — 학생용 /courses/lectures/{id}/stream-url 은
    수강 등록(enrollment)이 있어야만 발급되는데, 관리자는 강의를 수강 중이
    아니어도(예: 방금 등록한 영상의 길이를 자동 감지하려고) video_url 을
    풀어봐야 한다. video_url 이 S3 오브젝트 키인 운영 환경(AWS 설정 시)에서는
    <video src="{video_url}"> 로 직접 로드해도 재생되지 않고 조용히
    실패해서, 길이 자동 감지가 항상 안 되고 있었다(2026-09, 버그 감사 중
    발견).
    """
    lecture = db.get(Lecture, lecture_id)
    if lecture is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="영상을 찾을 수 없습니다.")
    url, expires = issue_stream_url(lecture.video_url, lecture.id)
    return StreamUrlResponse(url=url, expires_in=expires)


@router.delete("/lectures/{lecture_id}", response_model=OkResponse)
def delete_lecture(lecture_id: int, db: Session = Depends(get_db)) -> OkResponse:
    lecture = db.get(Lecture, lecture_id)
    if lecture is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="영상을 찾을 수 없습니다.")
    db.delete(lecture)
    db.commit()
    return OkResponse()


@router.get("/courses", response_model=list[CourseListItem])
def admin_list_courses(db: Session = Depends(get_db)) -> list[Course]:
    """어드민 전용: 비활성 강의도 포함, 심리상담 카테고리는 제외."""
    from app.models.course import CourseCategory as _CC
    return list(
        db.scalars(
            select(Course)
            .where(Course.category != _CC.COUNSELING)
            .order_by(Course.id)
        ).all()
    )


@router.get("/courses/{course_id}/quiz", response_model=QuizRead)
def get_quiz(course_id: int, db: Session = Depends(get_db)) -> QuizRead:
    course = db.get(Course, course_id)
    if course is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="강의를 찾을 수 없습니다.")

    quiz = db.scalar(
        select(Quiz)
        .where(Quiz.course_id == course_id)
        .options(selectinload(Quiz.questions).selectinload(QuizQuestion.options))
    )
    if quiz is None:
        return QuizRead(exists=False, questions=[])
    return QuizRead(exists=True, questions=quiz.questions)


@router.post("/courses/{course_id}/quiz", response_model=OkResponse)
def set_quiz(course_id: int, payload: QuizSet, db: Session = Depends(get_db)) -> OkResponse:
    course = db.get(Course, course_id)
    if course is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="강의를 찾을 수 없습니다.")

    # 정답 옵션이 정확히 하나인지 검증
    for q in payload.questions:
        correct = sum(1 for o in q.options if o.is_correct)
        if correct != 1:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                detail=f"각 문항의 정답은 정확히 1개여야 합니다 (문제: {q.question_text[:30]}...).",
            )

    existing = db.scalar(select(Quiz).where(Quiz.course_id == course_id))
    if existing is not None:
        db.delete(existing)
        db.flush()

    quiz = Quiz(course_id=course_id)
    for idx, q in enumerate(payload.questions):
        question = QuizQuestion(question_text=q.question_text, order_index=idx)
        question.options = [
            QuizOption(option_text=o.option_text, is_correct=o.is_correct) for o in q.options
        ]
        quiz.questions.append(question)
    db.add(quiz)
    db.commit()
    return OkResponse()


# ---------- orders ------------------------------------------------------------


# (2026-09 갱신: 가상계좌도 계좌가 실제 발급된 건만 "입금 대기"로 본다 —
# 결제창만 열었다 닫아 계좌가 없는 주문은 입금할 수 없어 빈 시도일 뿐이다.)
# 카드/간편결제 등 무통장입금이 아닌 결제대기(PENDING)는 관리자가 할 일이
# 없다 — 무통장입금만 "입금 확인" 버튼이 필요하고, 나머지는 토스가 알아서
# 승인하거나 24시간 뒤 자동취소된다(orders.py _cancel_stale_pending).
# 결제창만 열었다 닫아도 주문이 하나 생기는 구조라(토스 위젯 호출 전에
# orderId 로 쓸 Order row 부터 미리 만들어야 함) 목록에 이런 "빈 시도"가
# 계속 쌓여서 관리자 화면을 어지럽혔다(2026-09, 실사용 중 지적) — 관리자
# 화면에서만 안 보이게 걸러내고, 데이터/자동취소 로직은 그대로 둔다.
def _order_query_for_admin(
    db: Session, *, status_filter: OrderStatus | None, user_id: int | None = None
):
    base = (
        select(Order, User, Course, LawyerPartner)
        .join(User, User.id == Order.user_id)
        .join(Course, Course.id == Order.course_id)
        .outerjoin(LawyerPartner, LawyerPartner.id == Order.lawyer_partner_id)
        .where(
            or_(
                Order.status != OrderStatus.PENDING,
                and_(
                    Order.payment_method == PaymentMethod.BANK_TRANSFER,
                    Order.va_account_number.is_not(None),
                ),
            )
        )
    )
    if status_filter is not None:
        base = base.where(Order.status == status_filter)
    if user_id is not None:
        base = base.where(Order.user_id == user_id)
    return base


@router.get("/orders", response_model=AdminOrdersResponse)
def list_orders(
    status_filter: OrderStatus | None = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    size: int = Query(default=20, ge=1, le=200),
    user_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
) -> AdminOrdersResponse:
    count_stmt = select(func.count(Order.id)).where(
        or_(
            Order.status != OrderStatus.PENDING,
            and_(
                Order.payment_method == PaymentMethod.BANK_TRANSFER,
                Order.va_account_number.is_not(None),
            ),
        )
    )
    if status_filter is not None:
        count_stmt = count_stmt.where(Order.status == status_filter)
    if user_id is not None:
        count_stmt = count_stmt.where(Order.user_id == user_id)
    total = db.scalar(count_stmt) or 0

    rows = db.execute(
        _order_query_for_admin(db, status_filter=status_filter, user_id=user_id)
        .order_by(Order.created_at.desc())
        .offset((page - 1) * size)
        .limit(size)
    ).all()

    items = [_row_from_order(o, u, c, lp) for (o, u, c, lp) in rows]
    return AdminOrdersResponse(items=items, total=total, page=page, size=size)


@router.post("/orders/{order_id}/cancel", response_model=OkResponse)
def cancel_order(order_id: int, db: Session = Depends(get_db)) -> OkResponse:
    """결제 전(PENDING) 주문 취소 — 예: 무통장 입금이 끝내 들어오지 않은 경우.

    아직 결제도 수강등록도 안 된 상태라 상태만 바꾸면 끝.
    """
    order = db.get(Order, order_id)
    if order is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="주문을 찾을 수 없습니다.")
    if order.status != OrderStatus.PENDING:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail="결제 대기 중인 주문만 취소할 수 있습니다."
        )
    order.status = OrderStatus.CANCELLED
    db.commit()
    return OkResponse()


@router.get("/orders/bundle/{bundle_id}", response_model=list[AdminOrderBundleSibling])
def admin_order_bundle_siblings(bundle_id: str, db: Session = Depends(get_db)) -> list[AdminOrderBundleSibling]:
    """환불 확인창에서 "이 주문을 환불하면 같이 환불되는 항목"을 보여주기
    위한 조회 — refund_order 가 실제로 건드리는 범위(같은 bundle_id 의
    PAID 주문 전체)와 반드시 같은 조건이어야 한다."""
    rows = db.execute(
        select(Order, Course)
        .join(Course, Course.id == Order.course_id)
        .where(Order.bundle_id == bundle_id, Order.status == OrderStatus.PAID)
        .order_by(Order.id)
    ).all()
    order_ids = [o.id for o, _ in rows]
    has_doc = set(
        db.scalars(
            select(IssuedDocument.order_id).where(
                IssuedDocument.order_id.in_(order_ids),
                IssuedDocument.status != IssuedDocumentStatus.REVOKED,
            )
        ).all()
    )
    return [
        AdminOrderBundleSibling(
            order_id=o.id,
            course_title=c.title,
            amount=o.amount,
            status=o.status,
            has_issued_document=o.id in has_doc,
        )
        for o, c in rows
    ]


def _revoke_issued_document(doc: IssuedDocument, db: Session) -> None:
    """환불된 주문에 딸린 발급 서류 무효화 — DB 상태 변경 + 실제 PDF 파일 삭제.

    /static 은 인증 없이 공개 서빙되므로 상태만 바꾸고 파일을 안 지우면,
    이미 URL 을 알고 있는(저장해둔) 사람은 여전히 다운로드할 수 있다.
    document_type 별로 실제 저장 경로 규칙이 달라(수료증: PDF_DIR, 심리상담
    의견서: FINALS_DIR) 타입을 보고 분기한다.
    """
    if doc.document_type == IssuedDocumentType.CERTIFICATE:
        if doc.access_token:
            (PDF_DIR / f"cert_{doc.access_token}.pdf").unlink(missing_ok=True)
            # 수료증과 세트로 발급되는 서약서도 같은 access_token 으로 저장돼
            # 있는데, 여긴 지금까지 안 지우고 있었다 — 환불 후에도 pledge_pdf_url
            # 이 그대로 남아 무인증 /static 경로로 계속 다운로드 가능했음
            # (2026-09, 버그 감사 중 발견).
            (PDF_DIR / f"pledge_{doc.access_token}.pdf").unlink(missing_ok=True)
            # 관리자가 /upload-final 로 정정본을 올린 경우엔 같은 파일명으로
            # PDF_DIR 가 아니라 FINALS_DIR 에 저장된다(2026-10) — 둘 다 시도.
            (FINALS_DIR / f"cert_{doc.access_token}.pdf").unlink(missing_ok=True)
            (FINALS_DIR / f"pledge_{doc.access_token}.pdf").unlink(missing_ok=True)
    elif doc.document_type == IssuedDocumentType.COUNSELING:
        # 심리상담 의견서 파일은 doc.access_token 이 아니라 survey.access_token
        # 으로 저장된다 — upload_final()이 재업로드 시 access_token unique
        # 제약에 걸리지 않도록 IssuedDocument.access_token 을 survey 것과
        # 일부러 독립적으로 발급하기 때문. 여기서 doc.access_token 으로
        # 지우려 하면 실제 파일명과 달라 missing_ok=True 에 조용히 묻히고
        # 파일이 그대로 남는다 — 환불된 심리상담 의견서(법원 제출용, 민감한
        # 설문 응답 포함)가 무인증 /static 경로로 계속 다운로드 가능했음
        # (2026-09, 버그 감사 중 발견). 같은 토큰으로 저장되는 AI 초안(.txt),
        # 양식 출력본(.docx/.pdf)도 함께 지운다.
        survey = db.scalar(
            select(CounselingSurvey).where(CounselingSurvey.order_id == doc.order_id)
        )
        if survey is not None and survey.access_token:
            token = survey.access_token
            (FINALS_DIR / f"{token}.pdf").unlink(missing_ok=True)
            (DRAFTS_DIR / f"{token}.txt").unlink(missing_ok=True)
            (EXPORTS_DIR / f"counseling_{token}.docx").unlink(missing_ok=True)
            (EXPORTS_DIR / f"counseling_{token}.pdf").unlink(missing_ok=True)
        if survey is not None:
            survey.final_pdf_url = None
            survey.ai_draft_url = None
            survey.access_token = None
    doc.status = IssuedDocumentStatus.REVOKED
    doc.access_token = None
    doc.pdf_url = None
    doc.pledge_pdf_url = None


@dataclass
class _RefundPlan:
    amount: int
    # 할인 조건(10만 원 이상)이 깨져 환불액에서 빠진 묶음 할인액
    forfeited_discount: int
    # 남는 항목들의 새 결제액(합계 = 남은 항목의 올바른 가격). 계산이 안 되는
    # 묶음(이관 데이터 등)은 None — 이때는 이 항목 결제액만 그대로 환불한다.
    remaining_amounts: dict[int, int] | None
    is_last: bool


def _plan_refund(db: Session, order: Order) -> _RefundPlan:
    """이 항목만 환불할 때 돌려줄 금액 계산(2026-10).

    묶음 할인 1만 원은 결제 시 마지막 항목 하나에 몰려 저장돼서, 그 금액
    그대로 환불하면 어느 항목을 고르느냐에 따라 결과가 들쭉날쭉하고, 일부
    환불로 10만 원 조건이 깨져도 할인이 그대로 남았다. 그래서 "지금 고객이
    낸 돈 - 남는 항목들의 올바른 가격(정가 기준, 조건 다시 판단)"을 환불한다.
    """
    if not order.bundle_id:
        return _RefundPlan(order.amount, 0, {}, True)
    return plan_refund_set(db, order.bundle_id, {order.id})


def plan_refund_set(db: Session, bundle_id: str, refund_ids: set[int]) -> _RefundPlan:
    """묶음 안의 여러 항목(refund_ids)을 함께 환불할 때 돌려줄 금액(2026-11, 묶음
    전체 환불 신청용). 한 항목만 넘기면 _plan_refund 와 같다."""
    from app.api.v1.orders import (
        BULK_DISCOUNT_AMOUNT,
        BULK_DISCOUNT_THRESHOLD,
        DETENTION_FEE_COURSE_TITLE,
    )

    paid = list(
        db.scalars(
            select(Order)
            .where(Order.bundle_id == bundle_id, Order.status == OrderStatus.PAID)
            .order_by(Order.id)
        ).all()
    )
    remaining = [o for o in paid if o.id not in refund_ids]
    held = sum(o.amount for o in paid)
    if not remaining:
        return _RefundPlan(held, 0, {}, True)
    fallback = _RefundPlan(sum(o.amount for o in paid if o.id in refund_ids), 0, None, False)
    if bundle_id.startswith("legacy-") or any(o.list_price is None for o in paid):
        return fallback

    fee_ids = set(
        db.scalars(select(Course.id).where(Course.title == DETENTION_FEE_COURSE_TITLE)).all()
    )
    has_lawyer = any(o.lawyer_partner_id for o in paid)

    def total_for(lines: list[Order], bd: int) -> int:
        base = sum(o.list_price for o in lines) - bd
        return base - (round(base * 0.1) if has_lawyer else 0)

    # 지금 묶음에 할인이 적용돼 있는지 결제액으로 역산 — 할인이 원래 없던
    # 묶음(심리상담 단독 구매 등)에 새로 생기지 않게 한다.
    current_bd = next(
        (bd for bd in (BULK_DISCOUNT_AMOUNT, 0) if total_for(paid, bd) == held), None
    )
    if current_bd is None:
        return fallback

    nonfee_remaining = sum(o.list_price for o in remaining if o.course_id not in fee_ids)
    new_bd = current_bd if nonfee_remaining >= BULK_DISCOUNT_THRESHOLD else 0
    new_total = total_for(remaining, new_bd)
    refund = max(0, min(held, held - new_total))

    # 남는 항목 결제액 재배분 — 결제 시와 같은 규칙(묶음 할인은 마지막 항목,
    # 변호사 할인은 금액 비중대로). 발송비 줄에는 할인을 몰지 않는다.
    amounts = {o.id: o.list_price for o in remaining}
    if new_bd:
        target = next(
            (o for o in reversed(remaining) if o.course_id not in fee_ids), remaining[-1]
        )
        amounts[target.id] -= new_bd
    if has_lawyer:
        base_sum = sum(amounts.values())
        lawyer = base_sum - new_total
        allocated = 0
        for i, o in enumerate(remaining):
            if i == len(remaining) - 1:
                cut = lawyer - allocated
            else:
                cut = (lawyer * amounts[o.id]) // base_sum if base_sum else 0
                allocated += cut
            amounts[o.id] -= cut
    return _RefundPlan(refund, current_bd - new_bd, amounts, False)


class RefundPreview(BaseModel):
    refund_amount: int
    forfeited_discount: int


@router.get("/orders/{order_id}/refund-preview", response_model=RefundPreview)
def refund_preview(order_id: int, db: Session = Depends(get_db)) -> RefundPreview:
    order = db.get(Order, order_id)
    if order is None or order.status != OrderStatus.PAID:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="결제 완료된 주문만 환불할 수 있습니다.")
    plan = _plan_refund(db, order)
    return RefundPreview(refund_amount=plan.amount, forfeited_discount=plan.forfeited_discount)


class RefundAccount(BaseModel):
    """토스 가상계좌 결제 건 환불받을 계좌. bank 는 토스 은행 숫자 코드."""

    bank_code: str = Field(min_length=2, max_length=8)
    account_number: str = Field(min_length=6, max_length=32)
    holder_name: str = Field(min_length=1, max_length=60)


class AdminRefundBody(BaseModel):
    refund_account: RefundAccount | None = None


def is_toss_virtual_account(order: Order) -> bool:
    """토스 가상계좌로 결제된 건(예전 아임웹 직접 무통장 입금과 구분)."""
    return order.payment_method == PaymentMethod.BANK_TRANSFER and bool(order.toss_payment_key)


@router.post("/orders/{order_id}/refund", response_model=OkResponse)
def refund_order(
    order_id: int,
    body: AdminRefundBody | None = None,
    db: Session = Depends(get_db),
) -> OkResponse:
    """결제 완료(PAID) 주문 환불 — 수강등록 취소 + 발급된 서류(있다면) 무효화까지 한 번에.

    법원 제출용 서류라 환불된 강의의 수료증/의견서가 계속 유효한 채로
    남아있으면 안 되므로, 이미 발급된 문서가 있으면 같이 무효화한다.
    """
    perform_refund(
        db,
        order_id,
        refund_account=body.refund_account if body else None,
        reason="관리자 환불 처리",
    )
    # 고객 환불 신청이 걸려 있던 주문을 관리자가 직접 환불했으면 신청도 닫는다.
    from app.models.refund_request import RefundRequest, RefundRequestStatus

    for r in db.scalars(
        select(RefundRequest).where(
            RefundRequest.order_id == order_id,
            RefundRequest.status == RefundRequestStatus.PENDING,
        )
    ).all():
        r.status = RefundRequestStatus.APPROVED
        r.decided_at = datetime.now(timezone.utc)
        r.refund_account_number = None
    db.commit()
    return OkResponse()


class BundleRefundItem(BaseModel):
    order_id: int
    course_title: str
    amount: int


class BundleRefundPreview(BaseModel):
    items: list[BundleRefundItem]
    total: int
    is_virtual_account: bool


def _paid_bundle_orders(db: Session, bundle_id: str) -> list[Order]:
    return list(
        db.scalars(
            select(Order)
            .where(Order.bundle_id == bundle_id, Order.status == OrderStatus.PAID)
            .order_by(Order.id)
        ).all()
    )


@router.get("/orders/bundle/{bundle_id}/refund-preview", response_model=BundleRefundPreview)
def bundle_refund_preview(bundle_id: str, db: Session = Depends(get_db)) -> BundleRefundPreview:
    """묶음 전체 환불 미리보기 — 결제 완료로 남아 있는 항목 전부."""
    paid = _paid_bundle_orders(db, bundle_id)
    if not paid:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="환불할 결제 완료 항목이 없습니다.")
    titles = {
        c.id: c.title
        for c in db.scalars(select(Course).where(Course.id.in_({o.course_id for o in paid}))).all()
    }
    return BundleRefundPreview(
        items=[
            BundleRefundItem(order_id=o.id, course_title=titles.get(o.course_id, "?"), amount=o.amount)
            for o in paid
        ],
        total=sum(o.amount for o in paid),
        is_virtual_account=is_toss_virtual_account(paid[0]),
    )


@router.post("/orders/bundle/{bundle_id}/refund", response_model=OkResponse)
def refund_bundle(
    bundle_id: str,
    body: AdminRefundBody | None = None,
    db: Session = Depends(get_db),
) -> OkResponse:
    """묶음 전체 환불(2026-11) — 결제 완료로 남은 항목을 하나씩 환불한다. 항목마다
    토스 부분 취소가 나가고 마지막 항목이 남은 금액 전부를 취소하므로, 합계는
    고객이 낸 금액과 같다. 항목마다 커밋하므로 중간에 실패해도 그때까지 환불된
    항목은 토스와 사이트 상태가 맞는다."""
    from app.models.refund_request import RefundRequest, RefundRequestStatus

    paid = _paid_bundle_orders(db, bundle_id)
    if not paid:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="환불할 결제 완료 항목이 없습니다.")
    for o in paid:
        perform_refund(
            db,
            o.id,
            refund_account=body.refund_account if body else None,
            reason="관리자 묶음 전체 환불",
        )
    for r in db.scalars(
        select(RefundRequest).where(
            RefundRequest.order_id.in_([o.id for o in paid]),
            RefundRequest.status == RefundRequestStatus.PENDING,
        )
    ).all():
        r.status = RefundRequestStatus.APPROVED
        r.decided_at = datetime.now(timezone.utc)
        r.refund_account_number = None
    db.commit()
    return OkResponse()


def perform_refund(
    db: Session,
    order_id: int,
    *,
    refund_account: RefundAccount | None,
    reason: str,
) -> None:
    """관리자 환불과 고객 환불 신청 승인이 같이 쓰는 실제 환불 처리."""
    order = db.get(Order, order_id)
    if order is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="주문을 찾을 수 없습니다.")
    if order.status != OrderStatus.PAID:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail="결제 완료된 주문만 환불 처리할 수 있습니다."
        )

    # 누른 항목만 환불한다(토스 부분 취소). 금액 계산은 _plan_refund 참고 —
    # 일부 환불로 10만 원 할인 조건이 깨지면 그 할인만큼 빼고 돌려준다.
    plan = _plan_refund(db, order)
    cancel_amount = None if plan.is_last else plan.amount
    bundle_orders = [order]

    # 카드/간편결제(Toss) 로 결제된 건이면 Toss 결제취소 API를 먼저 호출해 실제로
    # 고객에게 돈이 돌아가게 한다. 이 호출 없이 DB 상태만 REFUNDED 로 바꾸면
    # 수강 권한/서류는 즉시 회수되는데 정작 결제된 돈은 그대로 남아있는 —
    # "환불 처리했다고 안내했는데 고객 카드에는 돈이 안 돌아온" 사고로 이어질
    # 수 있었다(2026-09 발견). TOSS_SECRET_KEY 미설정(로컬 개발) 환경에서는
    # 실 호출이 불가능하므로 기존처럼 DB 상태만 갱신한다.
    #
    # 가상계좌(무통장입금 자동화 업그레이드 이후)는 toss_payment_key 가
    # 있어도 이 자동 취소에서 제외한다 — 토스 결제취소 API는 가상계좌
    # 결제 취소 시 refundReceiveAccount(환불 받을 계좌 bank/accountNumber/
    # holderName)를 필수로 요구하는데, 우리는 그 정보를 안 받고 있어서
    # 이 호출이 그대로 400 에러로 실패해 환불 전체가 막혀버린다
    # (2026-09 발견). 환불계좌 입력 UI를 따로 만들기 전까진 기존처럼
    # 관리자가 계좌로 직접 환불해야 한다.
    # 할인이 몰려 0원이 된 항목은 돌려줄 돈이 없으니 토스 호출 없이 상태만 바꾼다.
    #
    # (2026-11) 가상계좌도 환불받을 계좌(refund_account)를 받으면 토스에 같이
    # 넘겨 자동 환불한다 — 아임웹 시절처럼 버튼 하나로 끝나게. 계좌 없이
    # 누르면 예전처럼 상태만 바꾸고 관리자가 직접 이체한다.
    is_va = order.payment_method == PaymentMethod.BANK_TRANSFER
    if (
        order.toss_payment_key
        and settings.TOSS_SECRET_KEY
        and (not is_va or refund_account is not None)
        and cancel_amount != 0
    ):
        payload: dict = {"cancelReason": reason}
        if cancel_amount is not None:
            payload["cancelAmount"] = cancel_amount
        if is_va and refund_account is not None:
            payload["refundReceiveAccount"] = {
                "bank": refund_account.bank_code,
                "accountNumber": refund_account.account_number.replace("-", "").replace(" ", ""),
                "holderName": refund_account.holder_name.strip(),
            }
        try:
            with httpx.Client(timeout=10.0) as client:
                res = client.post(
                    f"{settings.TOSS_API_BASE}/v1/payments/{order.toss_payment_key}/cancel",
                    auth=(secret_key_for_mid(order.toss_mid), ""),
                    json=payload,
                )
        except httpx.HTTPError as exc:
            raise HTTPException(
                status.HTTP_502_BAD_GATEWAY,
                detail=f"결제 게이트웨이 취소 호출에 실패했습니다: {exc!s}",
            ) from exc
        if res.status_code != 200:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                detail=f"토스 결제 취소 실패: {res.text}",
            )

    # 남는 항목들의 결제액을 새 가격으로 맞춰야 매출 통계와 다음 환불 계산이 맞는다.
    if plan.remaining_amounts:
        for o in db.scalars(select(Order).where(Order.id.in_(plan.remaining_amounts))).all():
            o.amount = plan.remaining_amounts[o.id]
    # 환불된 항목 금액은 실제로 돌려준 금액으로 남긴다.
    order.amount = plan.amount

    for o in bundle_orders:
        o.status = OrderStatus.REFUNDED

        # order_type 과 무관하게 결제 승인 시(_ensure_enrollment, orders.py)
        # 항상 Enrollment 가 생성되므로(심리상담도 예외 아님) 환불 시에도
        # order_type 으로 가르지 않고 항상 정리한다 — COURSE 만 지웠을 때는
        # 환불된 심리상담이 "수강 중"으로 계속 남는 버그가 있었음.
        # 수용자용 주문은 신청자 수강 등록을 만들지 않는다(_ensure_enrollment).
        # 여기서 지우면 같은 강의를 본인용으로도 산 신청자의 수강 기록(진도·
        # 수료)이 함께 날아간다(2026-10 점검 중 발견).
        enrollment = (
            None
            if o.detention_inmate
            else db.scalar(
                select(Enrollment).where(
                    Enrollment.user_id == o.user_id,
                    Enrollment.course_id == o.course_id,
                )
            )
        )
        if enrollment is not None:
            db.delete(enrollment)

        docs = list(
            db.scalars(select(IssuedDocument).where(IssuedDocument.order_id == o.id)).all()
        )
        for doc in docs:
            _revoke_issued_document(doc, db)

    db.commit()


# ---------- surveys -----------------------------------------------------------


@router.get("/surveys", response_model=list[AdminSurveyRow])
def list_surveys(db: Session = Depends(get_db)) -> list[AdminSurveyRow]:
    rows = db.execute(
        select(CounselingSurvey, User, Course, Order.order_type, Order.bundle_id)
        .join(Order, Order.id == CounselingSurvey.order_id)
        .join(User, User.id == CounselingSurvey.user_id)
        .join(Course, Course.id == Order.course_id)
        .order_by(CounselingSurvey.submitted_at.desc())
    ).all()

    return [
        AdminSurveyRow(
            id=s.id,
            order_id=s.order_id,
            order_type=ot,
            bundle_id=bundle_id,
            username=u.username,
            course_title=c.title,
            status=s.status,
            submitted_at=s.submitted_at,
            draft_sent_at=s.draft_sent_at,
            completed_at=s.completed_at,
            ai_draft_url=s.ai_draft_url,
            final_pdf_url=s.final_pdf_url,
            draft_narrative_omitted=_draft_narrative_omitted(s.ai_draft_url),
        )
        for (s, u, c, ot, bundle_id) in rows
    ]


@router.get("/surveys/{survey_id}", response_model=AdminSurveyDetail)
def get_survey_detail(survey_id: int, db: Session = Depends(get_db)) -> AdminSurveyDetail:
    survey = db.get(CounselingSurvey, survey_id)
    if survey is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="설문을 찾을 수 없습니다.")
    order = db.get(Order, survey.order_id)
    user = db.get(User, survey.user_id) if survey.user_id else None
    course = db.get(Course, order.course_id) if order else None
    from app.models.order import OrderType as _OT
    return AdminSurveyDetail(
        id=survey.id,
        order_id=survey.order_id,
        order_type=order.order_type if order else _OT.COURSE,
        bundle_id=order.bundle_id if order else None,
        username=user.username if user else "-",
        user_email=user.email if user else None,
        course_title=course.title if course else "-",
        status=survey.status,
        submitted_at=survey.submitted_at,
        draft_sent_at=survey.draft_sent_at,
        completed_at=survey.completed_at,
        ai_draft_url=survey.ai_draft_url,
        final_pdf_url=survey.final_pdf_url,
        draft_narrative_omitted=_draft_narrative_omitted(survey.ai_draft_url),
        responses=survey.responses or {},
        call_note_1=survey.call_note_1,
        call_note_2=survey.call_note_2,
        call_note_3=survey.call_note_3,
        call_date_1=survey.call_date_1,
        call_date_2=survey.call_date_2,
        call_date_3=survey.call_date_3,
    )


@router.patch("/surveys/{survey_id}/call-notes", response_model=AdminSurveyDetail)
def update_survey_call_notes(
    survey_id: int,
    payload: AdminSurveyCallNotesUpdate,
    db: Session = Depends(get_db),
) -> AdminSurveyDetail:
    """전화 심화상담 회차별 통화 메모 저장 — 초안을 다시 만들지는 않는다.
    메모 저장 후 "다시 생성" 버튼을 눌러야 저장된 메모가 반영된 새 초안이
    나온다(저장과 재생성을 분리해, 통화 하나 끝날 때마다 바로 메모만 남겨둘
    수 있게 한다, 2026-10)."""
    survey = db.get(CounselingSurvey, survey_id)
    if survey is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="설문을 찾을 수 없습니다.")
    survey.call_note_1 = payload.call_note_1
    survey.call_note_2 = payload.call_note_2
    survey.call_note_3 = payload.call_note_3
    survey.call_date_1 = payload.call_date_1
    survey.call_date_2 = payload.call_date_2
    survey.call_date_3 = payload.call_date_3
    db.commit()
    return get_survey_detail(survey_id, db)


@router.post("/surveys/{survey_id}/upload-final", response_model=AdminSurveyRow)
async def upload_final(
    survey_id: int,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> AdminSurveyRow:
    survey = db.get(CounselingSurvey, survey_id)
    if survey is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="설문을 찾을 수 없습니다.")
    if file.content_type not in {"application/pdf", "application/octet-stream"}:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            detail="PDF 파일만 업로드 가능합니다.",
        )

    # /static 은 인증 없이 공개 서빙되므로 파일명은 survey.id 가 아니라
    # 추측 불가능한 access_token 을 사용 (2026-09 발견·수정).
    token = survey.access_token or secrets.token_urlsafe(24)
    survey.access_token = token

    FINALS_DIR.mkdir(parents=True, exist_ok=True)
    target = FINALS_DIR / f"{token}.pdf"
    target.write_bytes(await file.read())

    pdf_url = f"/static/finals/{token}.pdf"
    survey.final_pdf_url = pdf_url
    survey.status = CounselingStatus.COMPLETED
    survey.completed_at = _now()

    order = db.get(Order, survey.order_id)
    user = db.get(User, survey.user_id) if survey.user_id else None
    if order is not None and user is not None:
        # 재업로드(최종본 교체)인 경우 이미 발급된(취소되지 않은) 문서 레코드가
        # 있을 수 있다 — 새로 INSERT 하면 survey.access_token 을 그대로 재사용하는
        # access_token 컬럼이 unique 제약에 걸려 500 에러가 났다(2026-09 발견).
        # 파일만 교체된 것이므로 기존 레코드의 pdf_url 만 갱신한다.
        existing_doc = db.scalar(
            select(IssuedDocument).where(
                IssuedDocument.order_id == order.id,
                IssuedDocument.document_type == IssuedDocumentType.COUNSELING,
                IssuedDocument.status != IssuedDocumentStatus.REVOKED,
            )
        )
        if existing_doc is not None:
            existing_doc.pdf_url = pdf_url
        else:
            # 심리상담 의견서도 구 사이트 발급 이력을 이어받는 동일 채번
            # 규칙을 쓴다 — 과정코드 "00"(cert_course_code 가 등록 안 된
            # 강의명에 기본으로 부여, 2026-09).
            sequence = reserve_next_sequence(db, cert_course_code(""))
            issue_number = build_issue_number("", sequence, _kst_today())
            doc = IssuedDocument(
                order_id=order.id,
                user_id=user.id,
                document_type=IssuedDocumentType.COUNSELING,
                recipient_name=user.username,
                recipient_birth=user.birth_date or datetime(2000, 1, 1).date(),
                pdf_url=pdf_url,
                issue_number=issue_number,
                # survey.access_token(=파일명 token)과는 독립된 값이어야 재업로드 시
                # unique 제약에 걸리지 않는다.
                access_token=secrets.token_urlsafe(24),
                status=IssuedDocumentStatus.READY,
                issued_at=_now(),
            )
            db.add(doc)

    db.commit()
    db.refresh(survey)

    if user is not None:
        background_tasks.add_task(
            send_final_to_user,
            to_email=user.email,
            recipient_name=user.username,
            # pdf_url 은 프런트에서 absUrl() 로 붙여 쓰는 상대경로라 DB엔 그대로
            # 저장하지만, 이메일 본문은 브라우저 컨텍스트가 없으므로 절대경로여야 함.
            pdf_url=f"{settings.BACKEND_BASE_URL}{pdf_url}",
        )

    course = db.get(Course, order.course_id) if order else None
    from app.models.order import OrderType as _OT
    return AdminSurveyRow(
        id=survey.id,
        order_id=survey.order_id,
        order_type=order.order_type if order else _OT.COURSE,
        bundle_id=order.bundle_id if order else None,
        username=user.username if user else "-",
        course_title=course.title if course else "-",
        status=survey.status,
        submitted_at=survey.submitted_at,
        draft_sent_at=survey.draft_sent_at,
        completed_at=survey.completed_at,
        ai_draft_url=survey.ai_draft_url,
        final_pdf_url=survey.final_pdf_url,
        draft_narrative_omitted=_draft_narrative_omitted(survey.ai_draft_url),
    )


# ---------- 의견서 양식 자동 채우기 (DOCX/PDF 다운로드) ----------------------


class ExportRequest(BaseModel):
    draft_text: str = Field(min_length=1)
    format: Literal["docx", "pdf"]


def _safe_filename_part(s: str) -> str:
    """Content-Disposition 값에 들어가도 안전한 ASCII filename fallback 용 정규화."""
    return "".join(c if c.isalnum() else "_" for c in s) or "survey"


@router.post("/surveys/{survey_id}/export")
def export_counseling_doc(
    survey_id: int,
    payload: ExportRequest,
    db: Session = Depends(get_db),
):
    survey = db.get(CounselingSurvey, survey_id)
    if survey is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="설문을 찾을 수 없습니다.")
    user = db.get(User, survey.user_id) if survey.user_id else None
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="설문 작성자를 찾을 수 없습니다.")
    order = db.get(Order, survey.order_id)
    course = db.get(Course, order.course_id) if order else None
    is_phone = course is not None and course.title == PHONE_COUNSELING_TITLE

    # exports 도 /static 하위(공개 서빙)라 survey.id 대신 토큰 기반 파일명 사용.
    token = survey.access_token or secrets.token_urlsafe(24)
    if survey.access_token != token:
        survey.access_token = token
        db.commit()

    EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
    docx_path = EXPORTS_DIR / f"counseling_{token}.docx"

    try:
        if is_phone:
            fill_phone_counseling_template(survey, user, payload.draft_text, docx_path)
        else:
            fill_counseling_template(survey, user, payload.draft_text, docx_path)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"양식 채우기 실패: {e}",
        )

    name_part = _safe_filename_part(user.username)
    date_part = datetime.now().strftime("%Y%m%d")

    if payload.format == "pdf":
        try:
            pdf_path = convert_office_to_pdf(docx_path, EXPORTS_DIR)
        except Exception as e:  # noqa: BLE001
            raise HTTPException(
                status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"PDF 변환 실패: {e}",
            )
        return FileResponse(
            pdf_path,
            media_type="application/pdf",
            filename=f"심리상담_의견서_{name_part}_{date_part}.pdf",
        )

    return FileResponse(
        docx_path,
        media_type=(
            "application/vnd.openxmlformats-officedocument."
            "wordprocessingml.document"
        ),
        filename=f"심리상담_의견서_{name_part}_{date_part}.docx",
    )


# ---------- 의견서 초안 LLM 재생성 -------------------------------------------


class RegenerateDraftRequest(BaseModel):
    # 추가 지시사항 (선택). 비어 있으면 기본 프롬프트만으로 재생성.
    extra_instructions: str = ""


class RegenerateDraftResponse(BaseModel):
    draft_text: str
    draft_url: str
    # 더미 텍스트(GEMINI_API_KEY 미설정뿐 아니라 키가 유효하지 않거나 API 호출이
    # 실패한 경우도 포함)인지 — draft_text 자체로 판단(is_dummy_draft). 설정값만
    # 보면 "키는 있는데 무효/실패"인 실제 장애 상황을 놓친다. 더미 문구가 본문에
    # 섞여 있어도 관리자가 훑어보다 놓칠 수 있어서, 프론트가 눈에 띄는 경고
    # 배너를 띄울 수 있도록 별도 플래그로 노출한다.
    is_dummy: bool
    # 우리 쪽 문제가 아니라 구글 Gemini 서버 자체의 일시적 과부하(503)로
    # 실패한 경우 — 프론트가 "잠시 후 다시 시도해주세요" 안내로 다르게
    # 보여줄 수 있도록 별도 플래그로 노출.
    is_transient_overload: bool = False
    is_content_blocked: bool = False
    is_narrative_omitted: bool = False


@router.post(
    "/surveys/{survey_id}/regenerate-draft",
    response_model=RegenerateDraftResponse,
)
def regenerate_draft(
    survey_id: int,
    payload: RegenerateDraftRequest,
    db: Session = Depends(get_db),
) -> RegenerateDraftResponse:
    survey = db.get(CounselingSurvey, survey_id)
    if survey is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, detail="설문을 찾을 수 없습니다."
        )

    order = db.get(Order, survey.order_id)
    course = db.get(Course, order.course_id) if order else None
    course_title = course.title if course else "(강의 정보 없음)"

    try:
        # 이 엔드포인트는 관리자가 브라우저에서 응답을 기다리는 동기 요청이라
        # generate_counseling_draft 의 기본 재시도 횟수(최대 12초 대기)를
        # 그대로 쓰면 요청이 너무 오래 걸린다 — 실패해도 관리자가 버튼을
        # 다시 누르면 되므로 최소한만 재시도(최대 4초 대기)한다.
        if course_title == PHONE_COUNSELING_TITLE:
            draft = generate_phone_counseling_draft(
                survey.responses,
                call_notes=[survey.call_note_1, survey.call_note_2, survey.call_note_3],
                extra_instructions=payload.extra_instructions,
                max_attempts=2,
            )
        else:
            draft = generate_counseling_draft(
                survey.responses,
                course_title,
                extra_instructions=payload.extra_instructions,
                max_attempts=2,
                call_notes=[survey.call_note_1, survey.call_note_2, survey.call_note_3],
            )
    except Exception as e:  # noqa: BLE001
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"초안 재생성 실패: {e}",
        )

    token = survey.access_token or secrets.token_urlsafe(24)
    survey.access_token = token

    DRAFTS_DIR.mkdir(parents=True, exist_ok=True)
    draft_path = DRAFTS_DIR / f"{token}.txt"
    draft_path.write_text(draft, encoding="utf-8")

    draft_url = f"/static/drafts/{token}.txt"
    survey.ai_draft_url = draft_url
    # 상태가 SUBMITTED 였다면 DRAFT_GENERATED 로 끌어올림 (이미 더 진행된 상태면 유지).
    if survey.status == CounselingStatus.SUBMITTED:
        survey.status = CounselingStatus.DRAFT_GENERATED
    db.commit()

    return RegenerateDraftResponse(
        draft_text=draft,
        draft_url=draft_url,
        is_dummy=is_dummy_draft(draft),
        is_transient_overload=is_transient_overload_draft(draft),
        is_content_blocked=is_content_blocked_draft(draft),
        is_narrative_omitted=is_narrative_omitted_draft(draft),
    )


# ---------- stats -------------------------------------------------------------


@router.get("/stats", response_model=AdminStats)
def admin_stats(db: Session = Depends(get_db)) -> AdminStats:
    today_start = _kst_day_start(_kst_today())
    yesterday_start = today_start - timedelta(days=1)

    total_users = db.scalar(select(func.count(User.id))) or 0
    total_enrollments = db.scalar(select(func.count(Enrollment.id))) or 0
    total_orders_paid = (
        db.scalar(select(func.count(Order.id)).where(Order.status == OrderStatus.PAID)) or 0
    )
    total_revenue = (
        db.scalar(
            select(func.coalesce(func.sum(Order.amount), 0)).where(
                Order.status == OrderStatus.PAID
            )
        )
        or 0
    )
    today_signups = (
        db.scalar(select(func.count(User.id)).where(User.created_at >= today_start)) or 0
    )
    today_paid_orders = (
        db.scalar(
            select(func.count(Order.id)).where(
                Order.status == OrderStatus.PAID,
                Order.paid_at >= today_start,
            )
        )
        or 0
    )
    today_revenue = (
        db.scalar(
            select(func.coalesce(func.sum(Order.amount), 0)).where(
                Order.status == OrderStatus.PAID,
                Order.paid_at >= today_start,
            )
        )
        or 0
    )
    yesterday_new_users = (
        db.scalar(
            select(func.count(User.id)).where(
                User.created_at >= yesterday_start,
                User.created_at < today_start,
            )
        )
        or 0
    )
    yesterday_orders = (
        db.scalar(
            select(func.count(Order.id)).where(
                Order.status == OrderStatus.PAID,
                Order.paid_at >= yesterday_start,
                Order.paid_at < today_start,
            )
        )
        or 0
    )
    yesterday_revenue = (
        db.scalar(
            select(func.coalesce(func.sum(Order.amount), 0)).where(
                Order.status == OrderStatus.PAID,
                Order.paid_at >= yesterday_start,
                Order.paid_at < today_start,
            )
        )
        or 0
    )
    month_start = _kst_day_start(_kst_today().replace(day=1))
    month_revenue = (
        db.scalar(
            select(func.coalesce(func.sum(Order.amount), 0)).where(
                Order.status == OrderStatus.PAID,
                Order.paid_at >= month_start,
            )
        )
        or 0
    )

    recent_rows = db.execute(
        _order_query_for_admin(db, status_filter=None)
        .order_by(Order.created_at.desc())
        .limit(5)
    ).all()
    recent = [_row_from_order(o, u, c, lp) for (o, u, c, lp) in recent_rows]

    # 인기 강의 top 5 (paid 매출 기준)
    top_rows = db.execute(
        select(Course.title, func.coalesce(func.sum(Order.amount), 0))
        .join(Course, Course.id == Order.course_id)
        .where(Order.status == OrderStatus.PAID)
        .group_by(Course.title)
        .order_by(func.coalesce(func.sum(Order.amount), 0).desc())
        .limit(5)
    ).all()
    top_courses: list[AdminTopCourse] = [
        AdminTopCourse(
            course_title=ct,
            revenue=int(rev),
            percentage=(round(int(rev) * 100 / total_revenue, 1) if total_revenue else 0.0),
        )
        for (ct, rev) in top_rows
    ]

    # 최근 가입 회원 (admin 제외, 더미가 아니어도 그대로 노출)
    recent_user_rows = list(
        db.scalars(
            select(User)
            .where(User.is_admin.is_(False))
            .order_by(User.created_at.desc())
            .limit(5)
        ).all()
    )
    recent_users = [
        AdminUserBrief(id=u.id, name=u.username, email=u.email, created_at=u.created_at)
        for u in recent_user_rows
    ]

    # 최근 활동 로그 (paid 결제 / 강의 수료 / Q&A 등록 union)
    activities: list[AdminActivity] = []
    # 1) 결제
    paid_acts = db.execute(
        select(Order, User, Course)
        .join(User, User.id == Order.user_id)
        .join(Course, Course.id == Order.course_id)
        .where(Order.status == OrderStatus.PAID, Order.paid_at.is_not(None))
        .order_by(Order.paid_at.desc())
        .limit(5)
    ).all()
    for o, u, c in paid_acts:
        activities.append(
            AdminActivity(
                type="order_paid",
                message=f"{u.username}님이 {c.title} 결제 완료",
                created_at=o.paid_at or o.created_at,
            )
        )
    # 2) 수료
    completed_acts = db.execute(
        select(Enrollment, User, Course)
        .join(User, User.id == Enrollment.user_id)
        .join(Course, Course.id == Enrollment.course_id)
        .where(Enrollment.is_completed.is_(True), Enrollment.completed_at.is_not(None))
        .order_by(Enrollment.completed_at.desc())
        .limit(5)
    ).all()
    for e, u, c in completed_acts:
        activities.append(
            AdminActivity(
                type="course_completed",
                message=f"{u.username}님이 {c.title} 수료",
                created_at=e.completed_at or _now(),
            )
        )
    # 3) Q&A
    from app.models.community import PostCategory as _PC  # local import 로 의존 최소화
    qna_acts = list(
        db.scalars(
            select(Post)
            .where(Post.category == _PC.QNA)
            .order_by(Post.created_at.desc())
            .limit(5)
        ).all()
    )
    for p in qna_acts:
        activities.append(
            AdminActivity(
                type="qna_posted",
                message=f"{p.author_name}님이 1:1 문의 등록",
                created_at=p.created_at,
            )
        )
    activities.sort(key=lambda a: a.created_at, reverse=True)
    recent_activities = activities[:5]

    # "할 일" 배너용 — 지금 관리자가 실제로 처리해야 하는 항목 수.
    pending_bank_transfer = (
        db.scalar(
            select(func.count(Order.id)).where(
                Order.status == OrderStatus.PENDING,
                Order.payment_method == PaymentMethod.BANK_TRANSFER,
                Order.va_account_number.is_not(None),
            )
        )
        or 0
    )
    # "검토 대기" = 아직 완료(관리자가 최종본 업로드) 안 된 전부. 정상
    # 흐름에서는 SENT_TO_STAFF 로 남지만(초안 생성 + 직원 메일발송까지 끝난
    # 상태), DRAFT_GENERATED 만으로 필터링했다가 실제로는 SENT_TO_STAFF 인
    # 건을 놓쳤다(2026-09, 실사용 중 발견) — 초안 생성이 아예 실패해 계속
    # SUBMITTED 로 멈춰있는 경우까지 포함해 "완료 아님"으로 넓게 잡는다.
    counseling_draft_review = (
        db.scalar(
            select(func.count(CounselingSurvey.id)).where(
                CounselingSurvey.status != CounselingStatus.COMPLETED
            )
        )
        or 0
    )
    unanswered_qna = (
        db.scalar(
            select(func.count(Post.id)).where(
                Post.category == _PC.QNA, Post.admin_reply.is_(None)
            )
        )
        or 0
    )
    from app.models.detention import DetentionApplication, DetentionStatus

    detention_to_process = (
        db.scalar(
            select(func.count(DetentionApplication.id)).where(
                or_(
                    DetentionApplication.status == DetentionStatus.RECEIVED,
                    and_(
                        DetentionApplication.status == DetentionStatus.MATERIALS_SENT,
                        DetentionApplication.learning_confirmed_at.is_not(None),
                    ),
                ),
                select(Order.id)
                .where(
                    Order.bundle_id == DetentionApplication.bundle_id,
                    Order.status == OrderStatus.PAID,
                )
                .exists(),
            )
        )
        or 0
    )
    from app.models.legal_letter import LegalLetter

    legal_letter_review = (
        db.scalar(select(func.count(LegalLetter.id)).where(LegalLetter.released_at.is_(None)))
        or 0
    )

    from app.models.refund_request import RefundRequest, RefundRequestStatus

    refund_requests_pending = (
        db.scalar(
            select(func.count(RefundRequest.id)).where(
                RefundRequest.status == RefundRequestStatus.PENDING
            )
        )
        or 0
    )

    todo = AdminTodoCounts(
        refund_requests_pending=refund_requests_pending,
        detention_to_process=detention_to_process,
        legal_letter_review=legal_letter_review,
        pending_bank_transfer=pending_bank_transfer,
        counseling_draft_review=counseling_draft_review,
        unanswered_qna=unanswered_qna,
    )

    return AdminStats(
        total_users=total_users,
        total_enrollments=total_enrollments,
        total_orders_paid=total_orders_paid,
        total_revenue=total_revenue,
        today_signups=today_signups,
        today_paid_orders=today_paid_orders,
        today_revenue=today_revenue,
        yesterday_new_users=yesterday_new_users,
        yesterday_orders=yesterday_orders,
        yesterday_revenue=yesterday_revenue,
        month_revenue=month_revenue,
        recent_orders=recent,
        top_courses=top_courses,
        recent_users=recent_users,
        recent_activities=recent_activities,
        todo=todo,
    )


@router.get("/statistics/sales", response_model=SalesStats)
def admin_sales_stats(
    days: int = Query(default=30, ge=1, le=365),
    course_days: int | None = Query(default=None, ge=1, le=365),
    db: Session = Depends(get_db),
) -> SalesStats:
    """매출 통계 — 이번달/전월/일별(기간 선택 가능)/상품별/결제수단별 집계.

    paid 상태 주문만 대상으로 함. paid_at 이 비어있는 데이터는 제외.
    course_days 는 상품별/결제수단별/심리상담 집계에만 적용되는 별도
    기간 — 일별 매출 그래프의 days 와는 독립적으로 "전체" vs "최근 N일"을
    고를 수 있게 한다(생략하면 기존과 동일하게 전체 기간).
    """
    today = _kst_today()
    this_month_start = _kst_day_start(today.replace(day=1))
    last_month_end = this_month_start  # 전월 마지막 분 + 1
    # 전월 1일
    if today.month == 1:
        last_month_start = datetime(today.year - 1, 12, 1, tzinfo=KST)
    else:
        last_month_start = datetime(today.year, today.month - 1, 1, tzinfo=KST)
    # days 일 전
    thirty_days_ago = _kst_day_start(today) - timedelta(days=days - 1)

    base = select(Order).where(Order.status == OrderStatus.PAID, Order.paid_at.is_not(None))

    # 이번달 / 전월 합계
    this_month_revenue = (
        db.scalar(
            select(func.coalesce(func.sum(Order.amount), 0)).where(
                Order.status == OrderStatus.PAID,
                Order.paid_at >= this_month_start,
            )
        )
        or 0
    )
    this_month_orders = (
        db.scalar(
            select(func.count(Order.id)).where(
                Order.status == OrderStatus.PAID,
                Order.paid_at >= this_month_start,
            )
        )
        or 0
    )
    last_month_revenue = (
        db.scalar(
            select(func.coalesce(func.sum(Order.amount), 0)).where(
                Order.status == OrderStatus.PAID,
                Order.paid_at >= last_month_start,
                Order.paid_at < last_month_end,
            )
        )
        or 0
    )
    avg_order_amount = (
        int(round(this_month_revenue / this_month_orders)) if this_month_orders > 0 else 0
    )

    # 일별 매출(+심리상담 몫) — DB 에서 Python 으로 집계 (DB 호환성 단순화)
    rows = db.execute(
        select(Order.paid_at, Order.amount, Course.category)
        .join(Course, Course.id == Order.course_id)
        .where(
            Order.status == OrderStatus.PAID,
            Order.paid_at.is_not(None),
            Order.paid_at >= thirty_days_ago,
        )
    ).all()
    daily: dict[str, dict[str, int]] = {}
    hourly_buckets = [{"orders": 0, "revenue": 0} for _ in range(24)]
    for paid_at, amount, category in rows:
        paid_at_kst = paid_at.astimezone(KST)
        hb = hourly_buckets[paid_at_kst.hour]
        hb["orders"] += 1
        hb["revenue"] += amount
        key = paid_at_kst.date().isoformat()
        bucket = daily.setdefault(key, {"revenue": 0, "orders": 0, "counseling_revenue": 0})
        bucket["revenue"] += amount
        bucket["orders"] += 1
        if category == CourseCategory.COUNSELING:
            bucket["counseling_revenue"] += amount
    from app.api.v1.ad_spend import daily_ad_cost, monthly_ad_cost

    daily_ads = daily_ad_cost(
        db, thirty_days_ago.date(), (_kst_day_start(today) + timedelta(days=1)).date()
    )
    daily_revenue: list[SalesStatsDaily] = []
    for i in range(days):
        d = (thirty_days_ago + timedelta(days=i)).date().isoformat()
        b = daily.get(d, {"revenue": 0, "orders": 0, "counseling_revenue": 0})
        daily_revenue.append(
            SalesStatsDaily(
                date=d,
                revenue=b["revenue"],
                orders=b["orders"],
                counseling_revenue=b["counseling_revenue"],
                ad_cost=daily_ads.get(d, 0),
            )
        )

    # 최근 12개월(이번달 포함) 월별 매출 — days/course_days 와 무관하게 항상
    # 고정 12개월 범위로 집계한다("연간 매출 추이"용, 일별 그래프의 기간
    # 선택기와는 별개).
    months: list[tuple[int, int]] = []
    y, m = today.year, today.month
    for _ in range(12):
        months.append((y, m))
        m -= 1
        if m == 0:
            m = 12
            y -= 1
    months.reverse()
    year_start = datetime(months[0][0], months[0][1], 1, tzinfo=KST)
    monthly_rows = db.execute(
        select(Order.paid_at, Order.amount).where(
            Order.status == OrderStatus.PAID,
            Order.paid_at.is_not(None),
            Order.paid_at >= year_start,
        )
    ).all()
    monthly_buckets: dict[tuple[int, int], dict[str, int]] = {
        ym: {"revenue": 0, "orders": 0} for ym in months
    }
    for paid_at, amount in monthly_rows:
        paid_at_kst = paid_at.astimezone(KST)
        key = (paid_at_kst.year, paid_at_kst.month)
        bucket = monthly_buckets.get(key)
        if bucket is not None:
            bucket["revenue"] += amount
            bucket["orders"] += 1
    ads_by_month = monthly_ad_cost(db)
    monthly_revenue = [
        SalesStatsMonthly(
            month=f"{y:04d}-{m:02d}",
            revenue=monthly_buckets[(y, m)]["revenue"],
            orders=monthly_buckets[(y, m)]["orders"],
            ad_cost=sum(ads_by_month.get(f"{y:04d}-{m:02d}", {}).values()),
            ad_cost_by_channel=ads_by_month.get(f"{y:04d}-{m:02d}", {}),
        )
        for (y, m) in months
    ]

    course_days_cutoff = (
        _kst_day_start(today) - timedelta(days=course_days - 1)
        if course_days is not None
        else None
    )

    # 상품(강의) 별 — course_days 지정 시 그 기간만, 아니면 전체 기간.
    by_course_stmt = (
        select(
            Course.title,
            Course.category,
            func.count(Order.id),
            func.coalesce(func.sum(Order.amount), 0),
        )
        .join(Course, Course.id == Order.course_id)
        .where(Order.status == OrderStatus.PAID)
    )
    if course_days_cutoff is not None:
        by_course_stmt = by_course_stmt.where(Order.paid_at >= course_days_cutoff)
    by_course_rows = db.execute(
        by_course_stmt.group_by(Course.title, Course.category).order_by(
            func.coalesce(func.sum(Order.amount), 0).desc()
        )
    ).all()
    by_course = [
        SalesStatsByCourse(course_title=ct, category=cat, count=cnt, revenue=rev)
        for (ct, cat, cnt, rev) in by_course_rows
    ]
    counseling_revenue = sum(
        row.revenue for row in by_course if row.category == CourseCategory.COUNSELING
    )

    # 결제수단 별 — 동일하게 course_days 적용.
    by_payment_stmt = select(
        Order.payment_method,
        func.count(Order.id),
        func.coalesce(func.sum(Order.amount), 0),
    ).where(Order.status == OrderStatus.PAID)
    if course_days_cutoff is not None:
        by_payment_stmt = by_payment_stmt.where(Order.paid_at >= course_days_cutoff)
    by_payment_rows = db.execute(
        by_payment_stmt.group_by(Order.payment_method).order_by(
            func.count(Order.id).desc()
        )
    ).all()
    by_payment = [
        SalesStatsByPayment(method=method, count=cnt, revenue=rev)
        for (method, cnt, rev) in by_payment_rows
    ]

    # 사용 안 하는 변수 — base 는 단순 hint 용
    _ = base
    return SalesStats(
        this_month_revenue=this_month_revenue,
        this_month_orders=this_month_orders,
        last_month_revenue=last_month_revenue,
        this_month_ad_cost=sum(ads_by_month.get(f"{today.year:04d}-{today.month:02d}", {}).values()),
        last_month_ad_cost=sum(
            ads_by_month.get(last_month_start.strftime("%Y-%m"), {}).values()
        ),
        avg_order_amount=avg_order_amount,
        daily_revenue=daily_revenue,
        monthly_revenue=monthly_revenue,
        by_course=by_course,
        by_payment=by_payment,
        counseling_revenue=counseling_revenue,
        hourly=[
            SalesStatsHourly(hour=h, orders=b["orders"], revenue=b["revenue"])
            for h, b in enumerate(hourly_buckets)
        ],
    )


@router.get("/statistics/visitors", response_model=VisitorStats)
def admin_visitor_stats(
    days: int = Query(default=30, ge=1, le=365),
    db: Session = Depends(get_db),
) -> VisitorStats:
    """방문자 통계 — GA4 연동 전 DB 기반 근사 지표.

    - 신규 가입자 (이번달 / 전월)
    - 누적 수강 신청
    - 이번달 전환율 = 이번달 신규 가입자 중 결제까지 이어진 사용자 비율
      (예전엔 "이번달 결제건수 / 이번달 신규가입" 이었는데, 분자가 신규가입자로
      한정되지 않아 기존 회원 결제까지 다 섞이고 한 명이 여러 번 결제하면
      100% 를 넘어버리는 등 숫자가 의미를 안 갖는 문제가 있었음. 지금은 "이번달
      가입자" 코호트 안에서만 전환 여부(0/1)를 세므로 0~100% 로 항상 유효함.)
    - 활성 사용자 1인당 평균 수강 신청 수
    - 일별 신규 가입자(기간 선택 가능) — 매출 통계의 일별 차트와 동일한 패턴
    """
    today = _kst_today()
    this_month_start = _kst_day_start(today.replace(day=1))
    if today.month == 1:
        last_month_start = datetime(today.year - 1, 12, 1, tzinfo=KST)
    else:
        last_month_start = datetime(today.year, today.month - 1, 1, tzinfo=KST)

    new_users_this_month = (
        db.scalar(
            select(func.count(User.id)).where(User.created_at >= this_month_start)
        )
        or 0
    )
    new_users_last_month = (
        db.scalar(
            select(func.count(User.id)).where(
                User.created_at >= last_month_start,
                User.created_at < this_month_start,
            )
        )
        or 0
    )
    total_enrollments = db.scalar(select(func.count(Enrollment.id))) or 0

    # 이번달 가입자 중 결제(PAID) 이력이 하나라도 있는 사용자 수 — 사용자
    # 단위로 distinct 를 세기 때문에 한 명이 여러 번 결제해도 1명으로만
    # 잡히고, 분자가 항상 분모(이번달 신규가입)의 부분집합이라 0~100% 를 벗어날 수 없다.
    converted_new_users_this_month = (
        db.scalar(
            select(func.count(func.distinct(Order.user_id))).where(
                Order.status == OrderStatus.PAID,
                Order.user_id.in_(
                    select(User.id).where(User.created_at >= this_month_start)
                ),
            )
        )
        or 0
    )
    conversion_rate = (
        round((converted_new_users_this_month / new_users_this_month) * 100, 1)
        if new_users_this_month > 0
        else 0.0
    )

    # 평균 수강 신청 수 — enrollments 가 있는 사용자만 분모 (활성)
    distinct_enrolled_users = (
        db.scalar(select(func.count(func.distinct(Enrollment.user_id)))) or 0
    )
    avg_courses_per_user = (
        round(total_enrollments / distinct_enrolled_users, 1)
        if distinct_enrolled_users > 0
        else 0.0
    )

    # 일별 신규 가입자 (최근 days 일) — 매출 통계 daily_revenue 와 동일한
    # 방식(DB 에서 Python 으로 집계)으로 구현.
    signup_window_start = _kst_day_start(today) - timedelta(days=days - 1)
    signup_rows = db.execute(
        select(User.created_at).where(User.created_at >= signup_window_start)
    ).all()
    signups_by_day: dict[str, int] = {}
    for (created_at,) in signup_rows:
        key = created_at.astimezone(KST).date().isoformat()
        signups_by_day[key] = signups_by_day.get(key, 0) + 1
    daily_signups: list[VisitorStatsDaily] = []
    for i in range(days):
        d = (signup_window_start + timedelta(days=i)).date().isoformat()
        daily_signups.append(VisitorStatsDaily(date=d, new_users=signups_by_day.get(d, 0)))

    return VisitorStats(
        new_users_this_month=new_users_this_month,
        new_users_last_month=new_users_last_month,
        total_enrollments=total_enrollments,
        conversion_rate=conversion_rate,
        daily_signups=daily_signups,
        avg_courses_per_user=avg_courses_per_user,
    )


# ---------- new admin endpoints ----------------------------------------------


@router.get("/courses/enrollment-counts", response_model=list[CourseEnrollmentCount])
def courses_enrollment_counts(db: Session = Depends(get_db)) -> list[CourseEnrollmentCount]:
    rows = db.execute(
        select(Course.id, Course.title, Course.category, func.count(Enrollment.id))
        .outerjoin(Enrollment, Enrollment.course_id == Course.id)
        .group_by(Course.id)
        .order_by(Course.id)
    ).all()
    return [
        CourseEnrollmentCount(
            course_id=cid, course_title=title, category=cat, enrollment_count=cnt
        )
        for (cid, title, cat, cnt) in rows
    ]


@router.get("/orders/{order_id}/documents", response_model=list[DocumentResponse])
def admin_order_documents(order_id: int, db: Session = Depends(get_db)) -> list[DocumentResponse]:
    order = db.get(Order, order_id)
    if order is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="주문을 찾을 수 없습니다.")
    docs = list(
        db.scalars(
            select(IssuedDocument)
            .where(IssuedDocument.order_id == order_id)
            .order_by(IssuedDocument.id.desc())
        ).all()
    )
    return [DocumentResponse.model_validate(d) for d in docs]


def _get_certificate_or_404(db: Session, document_id: int) -> tuple[IssuedDocument, Order, Course]:
    doc = db.get(IssuedDocument, document_id)
    if doc is None or doc.document_type != IssuedDocumentType.CERTIFICATE:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="수료증을 찾을 수 없습니다.")
    if doc.status == IssuedDocumentStatus.REVOKED:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail="환불로 무효화된 서류는 수정할 수 없습니다."
        )
    order = db.get(Order, doc.order_id)
    course = db.get(Course, order.course_id) if order else None
    if order is None or course is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="주문/강의 정보를 찾을 수 없습니다.")
    return doc, order, course


@router.patch("/certificates/{document_id}", response_model=DocumentResponse)
def admin_correct_certificate(
    document_id: int,
    payload: AdminCertificateCorrection,
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """수료증/서약서 수령인 이름·생년월일 오타 정정 — 수강생 본인은 스스로
    고칠 방법이 없고(발급은 주문당 1회로 고정) 관리자만 가능하다(2026-10,
    "생년월일 잘못 입력" 문의로 추가). 여기서 고친 값은 다음 /export 부터
    반영되고, 이미 공개된 PDF 자체는 별도로 /upload-final 로 교체해야
    고객에게 반영된다."""
    doc, _, _ = _get_certificate_or_404(db, document_id)
    doc.recipient_name = payload.recipient_name
    doc.recipient_birth = payload.recipient_birth
    db.commit()
    db.refresh(doc)
    return DocumentResponse.model_validate(doc)


@router.post("/certificates/{document_id}/export")
def admin_export_certificate(
    document_id: int,
    payload: AdminCertificateExportRequest,
    db: Session = Depends(get_db),
):
    """관리자가 파워포인트로 다운로드해 직접 다듬을 수 있도록, 현재 DB에
    저장된 값(정정했다면 정정된 값)으로 서식을 채운 PPTX를 내려준다. 수료증은
    원본이 DOCX 가 아니라 과정별 전용 PPTX 템플릿이라 워드가 아닌 파워포인트
    파일이 내려간다. 여기서 만든 파일이 그대로 공개되는 게 아니다 — 다듬은
    뒤 PDF로 내보내 /upload-final 로 업로드해야 고객에게 반영된다(반성문·
    탄원서 export/upload-final 과 동일한 패턴)."""
    doc, order, course = _get_certificate_or_404(db, document_id)
    issued_date = (
        doc.issued_at.astimezone(timezone(timedelta(hours=9))).date()
        if doc.issued_at
        else datetime.now(timezone.utc).date()
    )
    file_token = f"export_{secrets.token_urlsafe(24)}"

    if payload.target == "pledge":
        path = export_pledge_pptx(
            course_title=course.title,
            cert_number=doc.issue_number,
            recipient_name=doc.recipient_name,
            issued_date=issued_date,
            file_token=file_token,
        )
        if path is None:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST, detail="이 강의는 서약서 템플릿이 없습니다."
            )
    else:
        path = export_certificate_pptx(
            course_title=course.title,
            cert_number=doc.issue_number,
            recipient_name=doc.recipient_name,
            birth_date=doc.recipient_birth,
            issued_date=issued_date,
            file_token=file_token,
        )

    label = "서약서" if payload.target == "pledge" else "수료증"
    name_part = "".join(c if c.isalnum() else "_" for c in doc.recipient_name) or "cert"
    return FileResponse(
        path,
        media_type=(
            "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        ),
        filename=f"{label}_{name_part}_{doc.issue_number}.pptx",
    )


@router.post("/certificates/{document_id}/upload-final", response_model=DocumentResponse)
async def admin_upload_final_certificate(
    document_id: int,
    target: Literal["certificate", "pledge"] = Form("certificate"),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> DocumentResponse:
    """관리자가 파워포인트에서 직접 다듬은 최종 PDF 업로드 — 이 파일이 그대로
    고객에게 공개된다. 언제든 다시 업로드해 교체할 수 있다(반성문·탄원서
    upload-final 과 동일). 발급 당시 자동 생성된 파일은 PDF_DIR 에 있지만,
    재업로드본은 심리상담 의견서와 같은 FINALS_DIR(캐시 금지 헤더 적용,
    main.py 참고)에 저장해 "재업로드했는데 브라우저 캐시 때문에 안 바뀐 것
    처럼 보이는" 문제를 피한다."""
    doc, _, _ = _get_certificate_or_404(db, document_id)
    if file.content_type not in {"application/pdf", "application/octet-stream"}:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="PDF 파일만 업로드 가능합니다.")
    if not doc.access_token:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="발급 토큰이 없는 문서입니다.")

    FINALS_DIR.mkdir(parents=True, exist_ok=True)
    prefix = "pledge" if target == "pledge" else "cert"
    filename = f"{prefix}_{doc.access_token}.pdf"
    (FINALS_DIR / filename).write_bytes(await file.read())

    if target == "pledge":
        doc.pledge_pdf_url = f"/static/finals/{filename}"
    else:
        doc.pdf_url = f"/static/finals/{filename}"
    db.commit()
    db.refresh(doc)
    return DocumentResponse.model_validate(doc)


@router.get("/certificates", response_model=AdminIssuedDocumentsResponse)
def list_issued_documents(
    page: int = Query(default=1, ge=1),
    size: int = Query(default=50, ge=1, le=200),
    document_type: IssuedDocumentType | None = Query(default=None),
    doc_status: IssuedDocumentStatus | None = Query(default=None, alias="status"),
    search: str | None = Query(default=None, max_length=100),
    db: Session = Depends(get_db),
) -> AdminIssuedDocumentsResponse:
    """법원 제출용 수료증/심리상담 의견서를 발급 건 단위로 전부 조회 —
    지금까지는 주문(Order) 하나씩 열어봐야만 발급 서류를 확인할 수 있어서
    "누구한테 뭐가 발급됐는지" 전체를 한눈에 볼 방법이 없었다(2026-09).
    """
    query = (
        select(IssuedDocument, User, Order, Course)
        .join(User, User.id == IssuedDocument.user_id)
        .join(Order, Order.id == IssuedDocument.order_id)
        .join(Course, Course.id == Order.course_id)
    )
    count_query = (
        select(func.count(IssuedDocument.id))
        .select_from(IssuedDocument)
        .join(User, User.id == IssuedDocument.user_id)
    )
    if document_type is not None:
        query = query.where(IssuedDocument.document_type == document_type)
        count_query = count_query.where(IssuedDocument.document_type == document_type)
    if doc_status is not None:
        query = query.where(IssuedDocument.status == doc_status)
        count_query = count_query.where(IssuedDocument.status == doc_status)
    if search:
        like = f"%{search.strip()}%"
        term = or_(
            IssuedDocument.recipient_name.ilike(like),
            User.username.ilike(like),
            User.email.ilike(like),
        )
        query = query.where(term)
        count_query = count_query.where(term)

    total = db.scalar(count_query) or 0
    rows = db.execute(
        query.order_by(IssuedDocument.id.desc()).offset((page - 1) * size).limit(size)
    ).all()

    items = [
        AdminIssuedDocumentRow(
            id=doc.id,
            order_id=doc.order_id,
            user_id=user.id,
            username=user.username,
            name=user.name,
            email=user.email,
            recipient_name=doc.recipient_name,
            document_type=doc.document_type,
            course_title=course.title,
            issue_number=doc.issue_number,
            status=doc.status,
            issued_at=doc.issued_at,
            pdf_url=doc.pdf_url,
            pledge_pdf_url=doc.pledge_pdf_url,
        )
        for doc, user, order, course in rows
    ]
    return AdminIssuedDocumentsResponse(items=items, total=total, page=page, size=size)


_NOTICE_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024  # 20MB
NOTICE_ATTACHMENTS_DIR = Path(__file__).resolve().parents[3] / "static" / "notice_attachments"


@router.post("/notices/upload-attachment")
async def upload_notice_attachment(file: UploadFile = File(...)) -> dict[str, str]:
    """자료실(자료 첨부) 게시물용 파일 업로드 — 지금까지는 이미 어딘가에
    올라가 있는 파일의 URL 을 직접 입력해야만 첨부할 수 있었다(2026-09,
    "자료실인데 파일 첨부가 안 된다" 는 지적으로 발견). /static 이 인증 없이
    공개 서빙되므로 파일명은 추측 불가능한 랜덤 토큰을 사용한다.
    """
    data = await file.read()
    if len(data) > _NOTICE_ATTACHMENT_MAX_BYTES:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail="파일 크기는 20MB를 초과할 수 없습니다."
        )
    NOTICE_ATTACHMENTS_DIR.mkdir(parents=True, exist_ok=True)
    suffix = Path(file.filename or "").suffix[:20]
    token = secrets.token_urlsafe(16)
    target = NOTICE_ATTACHMENTS_DIR / f"{token}{suffix}"
    target.write_bytes(data)
    original_name = Path(file.filename or "").name or "첨부파일"
    return {
        "file_url": f"/static/notice_attachments/{target.name}",
        "file_name": original_name,
    }


@router.patch("/notices/{notice_id}", response_model=NoticeDetail)
def patch_notice(notice_id: int, payload: NoticePatch, db: Session = Depends(get_db)) -> NoticeDetail:
    notice = db.get(Notice, notice_id)
    if notice is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="공지를 찾을 수 없습니다.")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(notice, field, value)
    db.commit()
    db.refresh(notice)
    return NoticeDetail.model_validate(notice)


@router.delete("/notices/{notice_id}", response_model=OkResponse)
def delete_notice(notice_id: int, db: Session = Depends(get_db)) -> OkResponse:
    notice = db.get(Notice, notice_id)
    if notice is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="공지를 찾을 수 없습니다.")
    db.delete(notice)
    db.commit()
    return OkResponse()


@router.patch("/posts/{post_id}", response_model=PostDetail)
def patch_post(post_id: int, payload: PostPatch, db: Session = Depends(get_db)) -> PostDetail:
    post = db.get(Post, post_id)
    if post is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="게시글을 찾을 수 없습니다.")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(post, field, value)
    db.commit()
    db.refresh(post)
    return PostDetail.model_validate(post)


@router.delete("/posts/{post_id}", response_model=OkResponse)
def delete_post(post_id: int, db: Session = Depends(get_db)) -> OkResponse:
    post = db.get(Post, post_id)
    if post is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="게시글을 찾을 수 없습니다.")
    from app.api.v1.post_images import delete_post_image_files

    delete_post_image_files(db, [post.id])
    db.delete(post)
    db.commit()
    return OkResponse()


@router.patch("/posts/{post_id}/reply", response_model=PostDetail)
def patch_post_reply(
    post_id: int, payload: PostAdminReply, db: Session = Depends(get_db)
) -> PostDetail:
    """관리자 답변 등록/수정. Q&A 카테고리에만 의미 있음."""
    post = db.get(Post, post_id)
    if post is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="게시글을 찾을 수 없습니다.")
    is_first_reply = not post.admin_reply
    post.admin_reply = payload.reply.strip()
    db.commit()
    db.refresh(post)

    # 답변 수정(이미 답변이 달려있던 경우)은 매번 메일 보내면 스팸이 되므로
    # 최초 답변 등록일 때만 알림을 보낸다. 과거(익명 허용 시절) 글은
    # user_id 가 NULL 이라 보낼 대상이 없다.
    if is_first_reply and post.user_id is not None:
        author = db.get(User, post.user_id)
        if author is not None:
            send_qna_reply_notification(
                to_email=author.email, title=post.title, reply=post.admin_reply
            )

    return PostDetail.model_validate(post)


class PostAuthorOrders(BaseModel):
    user: AdminUser | None
    orders: list[AdminOrderRow]


@router.get("/posts/{post_id}/author-orders", response_model=PostAuthorOrders)
def post_author_orders(post_id: int, db: Session = Depends(get_db)) -> PostAuthorOrders:
    """1:1 문의 답변 화면에서 문의한 회원의 주문·상태를 바로 보기 위함(2026-12).
    환불 등 처리는 주문 화면(같은 회원으로 걸러진 상태)에서 한다."""
    post = db.get(Post, post_id)
    if post is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="게시글을 찾을 수 없습니다.")
    if post.user_id is None or db.get(User, post.user_id) is None:
        return PostAuthorOrders(user=None, orders=[])
    rows = db.execute(
        _order_query_for_admin(db, status_filter=None, user_id=post.user_id)
        .order_by(Order.created_at.desc())
        .limit(50)
    ).all()
    return PostAuthorOrders(
        user=get_admin_user(post.user_id, db),
        orders=[_row_from_order(o, u, c, lp) for (o, u, c, lp) in rows],
    )


class InquiryDraftResponse(BaseModel):
    draft: str
    todo: str = ""
    notes: str


@router.post("/posts/{post_id}/ai-draft", response_model=InquiryDraftResponse)
def ai_draft_post_reply(post_id: int, db: Session = Depends(get_db)) -> InquiryDraftResponse:
    """1:1 문의 답변 초안을 AI 로 생성(저장·발송 안 함). 관리자가 검토 후 저장한다."""
    from app.core.inquiry_ai import InquiryAIError, generate_inquiry_draft

    post = db.get(Post, post_id)
    if post is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="게시글을 찾을 수 없습니다.")
    try:
        result = generate_inquiry_draft(db, post)
    except InquiryAIError as e:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail=str(e)) from e
    return InquiryDraftResponse(**result)


# ---------- faq (자주 묻는 질문) -----------------------------------------------


@router.get("/faq", response_model=list[FaqRead])
def admin_list_faqs(db: Session = Depends(get_db)) -> list[Faq]:
    """공개용 /faq 와 달리 비활성 항목까지 전부 반환 (관리자 목록용)."""
    return list(db.scalars(select(Faq).order_by(Faq.order_index, Faq.id)).all())


@router.post("/faq", response_model=FaqRead, status_code=status.HTTP_201_CREATED)
def create_faq(payload: FaqCreate, db: Session = Depends(get_db)) -> Faq:
    faq = Faq(**payload.model_dump())
    db.add(faq)
    db.commit()
    db.refresh(faq)
    return faq


@router.patch("/faq/{faq_id}", response_model=FaqRead)
def patch_faq(faq_id: int, payload: FaqPatch, db: Session = Depends(get_db)) -> Faq:
    faq = db.get(Faq, faq_id)
    if faq is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="FAQ를 찾을 수 없습니다.")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(faq, field, value)
    db.commit()
    db.refresh(faq)
    return faq


@router.delete("/faq/{faq_id}", response_model=OkResponse)
def delete_faq(faq_id: int, db: Session = Depends(get_db)) -> OkResponse:
    faq = db.get(Faq, faq_id)
    if faq is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="FAQ를 찾을 수 없습니다.")
    db.delete(faq)
    db.commit()
    return OkResponse()


# ---------- 변호사 사무실 리퍼럴 파트너 ----------------------------------------


def _partner_referral_count(db: Session, partner_id: int) -> tuple[int, int]:
    """(결제완료 주문 수, 결제금액 합계)."""
    count, amount = db.execute(
        select(func.count(Order.id), func.coalesce(func.sum(Order.amount), 0)).where(
            Order.lawyer_partner_id == partner_id, Order.status == OrderStatus.PAID
        )
    ).one()
    return int(count), int(amount)


def _admin_partner_row(
    partner: LawyerPartner, referral: tuple[int, int] = (0, 0)
) -> AdminLawyerPartnerRow:
    return AdminLawyerPartnerRow(
        id=partner.id,
        law_firm_name=partner.law_firm_name,
        lawyer_name=partner.lawyer_name,
        email=partner.email,
        phone=partner.phone,
        referral_code=partner.referral_code,
        portal_token=partner.portal_token,
        status=partner.status,
        created_at=partner.created_at,
        referral_order_count=referral[0],
        referral_total_amount=referral[1],
    )


def _send_portal_email(partner: LawyerPartner) -> bool:
    if not partner.email:
        return False
    portal_url = f"{settings.FRONTEND_BASE_URL}/partner/my/{partner.portal_token}"
    return send_lawyer_partner_portal(
        to_email=partner.email,
        law_firm_name=partner.law_firm_name,
        lawyer_name=partner.lawyer_name,
        portal_url=portal_url,
        referral_code=partner.referral_code,
    )


@router.get("/lawyer-partners", response_model=list[AdminLawyerPartnerRow])
def admin_list_lawyer_partners(db: Session = Depends(get_db)) -> list[AdminLawyerPartnerRow]:
    """비활성 항목까지 전부 반환(관리자 목록용) + 파트너별 누적 결제완료
    주문 수(리퍼럴 통계)."""
    counts: dict[int, tuple[int, int]] = {
        pid: (int(cnt), int(amt))
        for pid, cnt, amt in db.execute(
            select(
                Order.lawyer_partner_id,
                func.count(Order.id),
                func.coalesce(func.sum(Order.amount), 0),
            )
            .where(
                Order.lawyer_partner_id.is_not(None),
                Order.status == OrderStatus.PAID,
            )
            .group_by(Order.lawyer_partner_id)
        ).all()
    }
    partners = list(
        db.scalars(
            select(LawyerPartner).order_by(LawyerPartner.created_at.desc())
        ).all()
    )
    return [_admin_partner_row(p, counts.get(p.id, (0, 0))) for p in partners]


@router.post(
    "/lawyer-partners", response_model=AdminLawyerPartnerRow, status_code=status.HTTP_201_CREATED
)
def create_lawyer_partner(
    payload: LawyerPartnerCreate, db: Session = Depends(get_db)
) -> AdminLawyerPartnerRow:
    """관리자가 직접 등록 — 승인 절차 없이 바로 ACTIVE(자가 신청은
    apply_lawyer_partner/PENDING 참고)."""
    # 충돌 확률은 사실상 0에 가깝지만(33^8 조합), 유니크 제약 위반으로 요청
    # 전체가 실패하는 것보단 재시도하는 게 안전하다.
    for _ in range(5):
        code = generate_referral_code()
        if db.scalar(select(LawyerPartner).where(LawyerPartner.referral_code == code)) is None:
            break
    partner = LawyerPartner(
        referral_code=code,
        portal_token=generate_portal_token(),
        status=LawyerPartnerStatus.ACTIVE,
        **payload.model_dump(),
    )
    db.add(partner)
    db.commit()
    db.refresh(partner)
    return _admin_partner_row(partner)


@router.patch("/lawyer-partners/{partner_id}", response_model=AdminLawyerPartnerRow)
def patch_lawyer_partner(
    partner_id: int, payload: LawyerPartnerPatch, db: Session = Depends(get_db)
) -> AdminLawyerPartnerRow:
    partner = db.get(LawyerPartner, partner_id)
    if partner is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="파트너를 찾을 수 없습니다.")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(partner, field, value)
    db.commit()
    db.refresh(partner)
    return _admin_partner_row(partner, _partner_referral_count(db, partner.id))


@router.post("/lawyer-partners/{partner_id}/send-portal-email", response_model=OkResponse)
def send_lawyer_partner_portal_email(
    partner_id: int, db: Session = Depends(get_db)
) -> OkResponse:
    """변호사 본인 전용 "마이페이지" 링크(추천 코드·QR·소개 현황 확인)를
    등록된 이메일로 재발송(승인 시 이미 한 번 발송되지만, 분실 등으로
    다시 보내야 할 때 사용)."""
    partner = db.get(LawyerPartner, partner_id)
    if partner is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="파트너를 찾을 수 없습니다.")
    if not partner.email:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, detail="등록된 이메일이 없습니다. 먼저 이메일을 입력해 주세요."
        )
    if not _send_portal_email(partner):
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, detail="이메일 발송에 실패했습니다.")
    return OkResponse()


@router.post("/lawyer-partners/{partner_id}/approve", response_model=AdminLawyerPartnerRow)
def approve_lawyer_partner(
    partner_id: int, db: Session = Depends(get_db)
) -> AdminLawyerPartnerRow:
    """/partner 에서 들어온 신청(PENDING)을 승인 — 바로 ACTIVE로 바꾸고,
    이메일이 있으면 추천 코드·포털 링크를 자동 발송한다. 이메일 발송이
    실패해도 승인 자체는 그대로 반영한다(관리자가 "이메일 발송" 버튼으로
    나중에 다시 보낼 수 있음)."""
    partner = db.get(LawyerPartner, partner_id)
    if partner is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="파트너를 찾을 수 없습니다.")
    partner.status = LawyerPartnerStatus.ACTIVE
    db.commit()
    db.refresh(partner)
    _send_portal_email(partner)
    return _admin_partner_row(partner, _partner_referral_count(db, partner.id))


@router.post("/lawyer-partners/{partner_id}/reject", response_model=AdminLawyerPartnerRow)
def reject_lawyer_partner(
    partner_id: int, db: Session = Depends(get_db)
) -> AdminLawyerPartnerRow:
    partner = db.get(LawyerPartner, partner_id)
    if partner is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="파트너를 찾을 수 없습니다.")
    partner.status = LawyerPartnerStatus.REJECTED
    db.commit()
    db.refresh(partner)
    return _admin_partner_row(partner, _partner_referral_count(db, partner.id))


@router.post("/lawyer-partners/{partner_id}/regenerate-code", response_model=AdminLawyerPartnerRow)
def regenerate_lawyer_partner_code(
    partner_id: int, db: Session = Depends(get_db)
) -> AdminLawyerPartnerRow:
    """코드 유출이 의심될 때 쓰는 재발급 — 기존 코드는 그 즉시 결제 화면에서
    더 이상 먹히지 않는다. 이메일은 자동으로 안 나가니(재발급은 "유출
    대응"이라 기존 이메일이 이미 새어나갔을 수 있어 같은 채널로 또 보내는
    게 안전하지 않을 수 있음), 관리자가 상황에 맞는 방법으로 변호사에게
    새 코드를 직접 전달해야 한다."""
    partner = db.get(LawyerPartner, partner_id)
    if partner is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="파트너를 찾을 수 없습니다.")
    for _ in range(5):
        code = generate_referral_code()
        if db.scalar(select(LawyerPartner).where(LawyerPartner.referral_code == code)) is None:
            break
    partner.referral_code = code
    db.commit()
    db.refresh(partner)
    return _admin_partner_row(partner, _partner_referral_count(db, partner.id))


@router.delete("/lawyer-partners/{partner_id}", response_model=OkResponse)
def delete_lawyer_partner(partner_id: int, db: Session = Depends(get_db)) -> OkResponse:
    """실제 삭제해도 과거 주문은 안전하다 — Order.lawyer_partner_id 가
    ON DELETE SET NULL 이라 주문 자체는 그대로 남고 리퍼럴 표시만 사라짐.
    주문 기록은 유지하고 선택지에서만 빼고 싶으면 PATCH 로 비활성화 권장."""
    partner = db.get(LawyerPartner, partner_id)
    if partner is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="파트너를 찾을 수 없습니다.")
    db.delete(partner)
    db.commit()
    return OkResponse()


# ---------- 시스템 상태 점검 ---------------------------------------------------


@router.get("/health", response_model=HealthResponse)
def system_health(db: Session = Depends(get_db)) -> HealthResponse:
    """배포 직후 조용히 깨져있기 쉬운 서버 의존성 점검 (DB/LibreOffice/한글폰트/
    수료증 템플릿/S3/SMTP/Gemini/토스). 2026-09 EC2 첫 배포 때 이 중 여러 개가
    실제로 깨져있었는데 실사용자가 수료증을 발급받으려다가 처음 발견했음 —
    배포 직후 이 화면 하나만 확인하면 바로 알 수 있게 하기 위함.
    """
    items = run_all_checks(db)
    return HealthResponse(
        all_ok=all(item.ok for item in items),
        checked_at=datetime.now(timezone.utc),
        items=items,
    )
