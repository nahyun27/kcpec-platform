from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.core.database import get_db
from app.core.deps import get_current_user, get_current_user_optional
from app.core.storage import issue_stream_url
from app.models.community import Post, PostCategory
from app.models.course import Course, CourseCategory
from app.models.enrollment import Enrollment, LectureProgress
from app.models.lecture import Lecture
from app.models.quiz import Quiz, QuizAttempt, QuizQuestion
from app.models.user import User
from app.schemas.course import (
    CourseDetail,
    CourseListItem,
    CourseReviewItem,
    LectureItem,
    PaginatedCourseReviews,
    StreamUrlResponse,
)
from app.schemas.enrollment import (
    EnrollmentStatus,
    EnrollmentWithProgress,
    LectureProgressItem,
    LectureProgressUpdate,
)
from app.schemas.quiz import (
    OptionItem,
    QuestionItem,
    QuizDetail,
    QuizResult,
    QuizSubmit,
)

router = APIRouter(tags=["courses"])

# 차시를 "완료"로 표시하려면 실제 시청 시간이 영상 길이의 이 비율 이상이어야
# 한다. sequential-unlock 만으로는 lecture_id 를 알면(강의 상세 응답에 그대로
# 노출됨) watched_seconds=0 인 채로 순서대로 PATCH 호출을 반복해 전 강의를
# 순식간에 "수료" 처리받을 수 있었다 — 실제 시청량 검증 없이는 순서 검증이
# 무의미했음. 프론트(watch/page.tsx)의 95% 자동완료 임계값보다 살짝 낮게
# 잡아, 재생 위치 반올림/네트워크 재시도 등으로 인한 정상 사용자의 오탐을
# 피한다.
MIN_LECTURE_WATCH_RATIO = 0.9
# lecture.duration_seconds 가 아직 0(신규 등록 직후, 어드민/수강생 누구도 아직
# 재생 안 해 백필 안 된 상태)일 때 쓰는 절대 하한 — 이 경우라도 0초 즉시완료는
# 막아야 한다.
MIN_LECTURE_WATCH_SECONDS_FALLBACK = 10
# watched_seconds 는 클라이언트가 보내는 그대로 신뢰돼 왔다 — 위 두 값으로
# "0초 즉시완료"는 막았지만, watched_seconds 자체를 duration 만큼 통째로
# 보내는 건 여전히 막지 못했다(실제로 한 프레임도 재생하지 않고 PATCH 한 번으로
# 차시를 "완료" 처리 가능했음, 재생속도 조절 기능은 없으므로 실시간 1배속이
# 유일한 정상 경로). 직전 갱신 이후 실제로 흐른 시간(첫 갱신이면 enrollment
# 등록 시각 기준)만큼만 watched_seconds 증가를 허용해 이 우회를 막는다 —
# 네트워크 재시도/탭 백그라운드 후 따라잡기 등 정상 케이스를 막지 않도록
# 넉넉한 배율과 유예를 둔다(2026-09, 버그 감사 중 발견).
WATCH_PROGRESS_MAX_RATE = 1.5
WATCH_PROGRESS_GRACE_SECONDS = 30
# 이 차시의 첫 진도 보고(진도 row 가 아직 없어 직전 갱신 시각 기준이 없는
# 경우)는 수강 등록 시각을 기준으로 삼지 않는다 — 그러면 등록 후 한참 지나
# 한 번에 여러 차시를 몰아서 완료 처리하는 게 여전히 가능해진다(각 차시의
# "첫 보고"가 전부 등록 시각을 기준으로 큰 경과시간을 가지므로). 대신 첫
# 보고에는 고정된 소량만 허용 — 프론트가 10초 간격으로 보고하므로 정상적인
# 첫 보고나 재연결 직후 따라잡기는 이 안에 들어오지만, "등록 후 기다렸다가
# 통째로 완료 신고"는 차시별로 막힌다.
WATCH_PROGRESS_FIRST_TOUCH_ALLOWANCE_SECONDS = 120
# 클라이언트가 감지한 duration 으로 lecture.duration_seconds 를 보정하는 로직은
# "저장된 값보다 클 때만" 갱신하므로, 신규 등록 직후(0) 상태에서 아무 값이나
# 한 번 보내면 그게 그대로 박제된다 — 터무니없이 큰 값을 보내면 그 차시는
# 영원히 90% 를 못 채워 완료 불가능해지고(HIGH), 반대로 극단적으로 작은 값을
# 보내면 그 즉시 "0.9초만 봐도 완료" 수준으로 완료 기준이 무력화된다. 이
# 플랫폼의 실제 차시 길이(330~972초, 2026-09 기준)를 벗어나는 값은 무시한다.
LECTURE_DURATION_SANE_MIN_SECONDS = 60
LECTURE_DURATION_SANE_MAX_SECONDS = 3600


# ---------- internal helpers ---------------------------------------------------


def _get_course_visible_to(
    db: Session, course_id: int, viewer: User | None
) -> Course:
    """비활성(is_active=false) 강의도 어드민/수강자에게는 노출.

    - 활성 강의: 모두 조회 가능
    - 비활성 강의: 어드민이거나 enrollment 가 있는 사용자만 조회 가능, 그 외 404
    """
    course = db.scalar(
        select(Course)
        .where(Course.id == course_id)
        .options(selectinload(Course.lectures))
    )
    if course is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="강의를 찾을 수 없습니다.")
    if course.is_active:
        return course
    # inactive — 어드민 OR 수강 등록자만 허용
    if viewer is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            detail="현재 준비 중인 강의입니다.",
        )
    if viewer.is_admin:
        return course
    enrolled = db.scalar(
        select(func.count(Enrollment.id)).where(
            Enrollment.user_id == viewer.id,
            Enrollment.course_id == course_id,
        )
    )
    if enrolled and enrolled > 0:
        return course
    raise HTTPException(
        status.HTTP_404_NOT_FOUND, detail="현재 준비 중인 강의입니다."
    )


def _get_enrollment(db: Session, user_id: int, course_id: int) -> Enrollment | None:
    return db.scalar(
        select(Enrollment)
        .where(Enrollment.user_id == user_id, Enrollment.course_id == course_id)
        .options(selectinload(Enrollment.progresses))
    )


def _check_enrollment_access(enrollment: Enrollment) -> None:
    """수강기간(expires_at) 만료 시 영상 재생/진도갱신/퀴즈 응시를 차단.

    expires_at 이 None 이면(레거시 enrollment) 기간 제한 없이 허용.
    """
    if enrollment.expires_at is not None and datetime.now(timezone.utc) > enrollment.expires_at:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail=(
                "수강 기간이 만료되었습니다. 연장이 필요하시면 "
                "admin@kcpec.co.kr 로 문의해 주세요."
            ),
        )


def _calc_overall_progress(course: Course, progresses: list[LectureProgress]) -> int:
    active_lectures = [lec for lec in course.lectures if lec.is_active]
    if not active_lectures:
        return 0
    completed_ids = {p.lecture_id for p in progresses if p.is_completed}
    completed = sum(1 for lec in active_lectures if lec.id in completed_ids)
    return int(round(completed * 100 / len(active_lectures)))


def _check_sequential_unlock(course: Course, lecture: Lecture, enrollment: Enrollment) -> None:
    """이전 차시를 다 완료하기 전엔 이 차시를 '완료'로 표시할 수 없게 막는다.

    프론트(watch/page.tsx)는 이전 차시가 끝나야 다음 차시 버튼이 활성화되도록
    UI 로 막아두지만, 그건 시각적인 제약일 뿐 PATCH /lectures/{id}/progress
    자체는 어떤 lecture_id 로도 호출 가능해서, lecture_id 만 알면(강의 상세
    응답에 그대로 노출됨) 앞 차시를 하나도 안 보고 바로 마지막 차시까지
    is_completed=true 로 찍어 수료 처리를 받을 수 있었다. 발급되는 수료증이
    법원 제출용 서류라 "실제로 안 봐도 수료 처리된다"는 건 이 서비스의
    핵심 가치를 무너뜨리는 문제라 서버에서도 같은 규칙을 강제한다.
    """
    active_lectures = sorted(
        (lec for lec in course.lectures if lec.is_active),
        key=lambda lec: lec.order_index,
    )
    completed_ids = {p.lecture_id for p in enrollment.progresses if p.is_completed}
    for lec in active_lectures:
        if lec.id == lecture.id:
            return
        if lec.id not in completed_ids:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                detail=f"'{lec.title}' 차시를 먼저 완료해야 합니다.",
            )


def _has_passed_quiz(db: Session, enrollment_id: int) -> bool:
    return db.scalar(
        select(func.count(QuizAttempt.id)).where(
            QuizAttempt.enrollment_id == enrollment_id,
            QuizAttempt.is_passed.is_(True),
        )
    ) > 0


def _maybe_complete_enrollment(
    db: Session,
    course: Course,
    enrollment: Enrollment,
) -> None:
    if enrollment.is_completed:
        return
    overall = _calc_overall_progress(course, enrollment.progresses)
    if overall >= course.min_progress_pct and _has_passed_quiz(db, enrollment.id):
        enrollment.is_completed = True
        enrollment.completed_at = datetime.now(timezone.utc)


# ---------- public: course catalog --------------------------------------------


@router.get("/courses", response_model=list[CourseListItem])
def list_courses(
    category: CourseCategory | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[Course]:
    stmt = select(Course).where(Course.is_active.is_(True)).order_by(Course.id.desc())
    if category is not None:
        stmt = stmt.where(Course.category == category)
    else:
        # 심리상담 프로그램은 강의가 아니라 상담 상품이므로 공개 강의 목록에서 제외.
        stmt = stmt.where(Course.category != CourseCategory.COUNSELING)
    return list(db.scalars(stmt).all())


# 맞춤 강의 찾기의 「○○○명 신청」 딱지(2026-11). 결제 완료 주문의 고유 회원 수
# (아임웹에서 옮겨 온 예전 주문 포함). 누구나 듣는 준법의식 강화·심리상담만.
_APPLICANT_CACHE: dict[str, object] = {"at": None, "data": None}
_APPLICANT_TTL_SECONDS = 600


@router.get("/courses/applicant-counts")
def applicant_counts(db: Session = Depends(get_db)) -> dict[str, int]:
    from app.models.order import Order, OrderStatus

    now = datetime.now(timezone.utc)
    at = _APPLICANT_CACHE["at"]
    if at is not None and (now - at).total_seconds() < _APPLICANT_TTL_SECONDS:  # type: ignore[operator]
        return _APPLICANT_CACHE["data"]  # type: ignore[return-value]

    def distinct_users(cond) -> int:
        return int(
            db.scalar(
                select(func.count(func.distinct(Order.user_id)))
                .join(Course, Course.id == Order.course_id)
                .where(Order.status == OrderStatus.PAID, cond)
            )
            or 0
        )

    data = {
        "law": distinct_users(Course.title == "준법의식 강화"),
        "counseling": distinct_users(Course.category == CourseCategory.COUNSELING),
    }
    _APPLICANT_CACHE.update(at=now, data=data)
    return data


# 맞춤 강의 찾기 2단계 「○○ 신청자의 NN%가 함께 신청했어요」(2026-11).
# 실제 결제 기록만 쓴다 — 리뉴얼(2026-10-23) 이후 결제한 회원 기준, 메인 강의
# 신청자 30명 이상 + 함께 신청 30% 이상인 조합만 돌려준다(낮으면 안 보여줌).
# 추가 강의 대부분이 리뉴얼 때 생겨서, 그 전 손님까지 세면 비율이 왜곡된다.
CO_PURCHASE_SINCE = datetime(2026, 10, 22, 15, 0, tzinfo=timezone.utc)  # 2026-10-23 00:00 KST
CO_PURCHASE_MIN_BUYERS = 30
CO_PURCHASE_MIN_RATE = 30
_CO_CACHE: dict[str, object] = {"at": None, "data": None}


@router.get("/courses/co-purchase-rates")
def co_purchase_rates(db: Session = Depends(get_db)) -> list[dict]:
    from collections import defaultdict

    from app.models.order import Order, OrderStatus

    now = datetime.now(timezone.utc)
    at = _CO_CACHE["at"]
    if at is not None and (now - at).total_seconds() < _APPLICANT_TTL_SECONDS:  # type: ignore[operator]
        return _CO_CACHE["data"]  # type: ignore[return-value]

    rows = db.execute(
        select(Order.user_id, Course.title)
        .join(Course, Course.id == Order.course_id)
        .where(Order.status == OrderStatus.PAID, Order.paid_at >= CO_PURCHASE_SINCE)
    ).all()
    by_user: dict[int, set[str]] = defaultdict(set)
    for uid, title in rows:
        by_user[uid].add(title)
    buyers: dict[str, int] = defaultdict(int)
    pair: dict[tuple[str, str], int] = defaultdict(int)
    for titles in by_user.values():
        for a in titles:
            buyers[a] += 1
            for b in titles:
                if a != b:
                    pair[(a, b)] += 1
    data = []
    for (main, addon), n in pair.items():
        total = buyers[main]
        if total < CO_PURCHASE_MIN_BUYERS:
            continue
        rate = n * 100 // total  # 내림 — 부풀리지 않게
        if rate >= CO_PURCHASE_MIN_RATE:
            data.append({"main": main, "addon": addon, "rate": rate})
    _CO_CACHE.update(at=now, data=data)
    return data


@router.get("/courses/my-enrollments", response_model=list[EnrollmentWithProgress])
def list_my_enrollments(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[EnrollmentWithProgress]:
    enrollments = list(
        db.scalars(
            select(Enrollment)
            .where(Enrollment.user_id == current_user.id)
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
    quiz_course_ids = set(
        db.scalars(select(Quiz.course_id).where(Quiz.course_id.in_(course_ids))).all()
    )

    out: list[EnrollmentWithProgress] = []
    for e in enrollments:
        course = courses_map.get(e.course_id)
        if course is None:
            continue
        active_lectures = sorted(
            (lec for lec in course.lectures if lec.is_active),
            key=lambda lec: lec.order_index,
        )
        completed_ids = {p.lecture_id for p in e.progresses if p.is_completed}
        completed_count = sum(1 for lec in active_lectures if lec.id in completed_ids)
        # "이어보기"로 다음에 볼 차시 — 순서상 처음 만나는 미완료 차시.
        next_lecture = next(
            (lec for lec in active_lectures if lec.id not in completed_ids), None
        )
        out.append(
            EnrollmentWithProgress(
                course_id=course.id,
                course_title=course.title,
                category=course.category,
                is_completed=e.is_completed,
                expires_at=e.expires_at,
                overall_progress_pct=_calc_overall_progress(course, e.progresses),
                has_quiz=course.id in quiz_course_ids,
                total_lectures=len(active_lectures),
                completed_lectures=completed_count,
                current_lecture_title=next_lecture.title if next_lecture else None,
                current_lecture_order=next_lecture.order_index if next_lecture else None,
            )
        )
    return out


@router.get("/courses/{course_id}", response_model=CourseDetail)
def get_course(
    course_id: int,
    db: Session = Depends(get_db),
    viewer: User | None = Depends(get_current_user_optional),
) -> CourseDetail:
    course = _get_course_visible_to(db, course_id, viewer)
    has_quiz = (
        db.scalar(select(func.count(Quiz.id)).where(Quiz.course_id == course_id)) or 0
    ) > 0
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
        lectures=[
            LectureItem.model_validate(lec) for lec in course.lectures if lec.is_active
        ],
        has_quiz=has_quiz,
    )


# ---------- reviews -----------------------------------------------------------


def _mask_author(name: str | None) -> str:
    """수강 후기 작성자명 마스킹 — 이름의 첫 글자 + ** (예: '김다람' → '김**').
    빈 문자열/None 인 경우 '익**' 로 안전하게 폴백.
    """
    if not name:
        return "익**"
    return f"{name[0]}**"


@router.get("/courses/{course_id}/reviews", response_model=PaginatedCourseReviews)
def list_course_reviews(
    course_id: int,
    page: int = Query(default=1, ge=1),
    size: int = Query(default=10, ge=1, le=100),
    db: Session = Depends(get_db),
) -> PaginatedCourseReviews:
    base = select(Post).where(
        Post.category == PostCategory.REVIEW,
        Post.course_id == course_id,
    )
    total = db.scalar(select(func.count()).select_from(base.subquery())) or 0
    average_rating = db.scalar(
        select(func.avg(Post.rating)).where(
            Post.category == PostCategory.REVIEW,
            Post.course_id == course_id,
        )
    )
    posts = list(
        db.scalars(
            base.order_by(Post.created_at.desc())
            .offset((page - 1) * size)
            .limit(size)
        ).all()
    )
    return PaginatedCourseReviews(
        items=[
            CourseReviewItem(
                id=p.id,
                content=p.content,
                created_at=p.created_at,
                author_name=_mask_author(p.author_name),
                rating=p.rating,
            )
            for p in posts
        ],
        total=total,
        page=page,
        size=size,
        average_rating=round(float(average_rating), 1) if average_rating is not None else None,
    )


# ---------- enrollment + progress ---------------------------------------------

# 주의: 예전(수료 후 결제) 모델의 무료 셀프 등록용 POST /courses/{id}/enroll
# 엔드포인트는 사전결제 모델 전환 후 제거됨 — 결제 없이 누구나 호출해
# enrollment 를 만들 수 있어 영상 스트리밍/진도/퀴즈 접근 전체를 무료로
# 우회할 수 있었다. enrollment 는 이제 orders.py 의 _ensure_enrollment
# (결제 승인 시점)에서만 생성된다.


@router.get("/courses/{course_id}/progress", response_model=EnrollmentStatus)
def get_progress(
    course_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> EnrollmentStatus:
    course = _get_course_visible_to(db, course_id, current_user)
    enrollment = _get_enrollment(db, current_user.id, course_id)
    if enrollment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="수강 등록 내역이 없습니다.")
    return _to_status(course, enrollment)


def _to_status(course: Course, enrollment: Enrollment) -> EnrollmentStatus:
    return EnrollmentStatus(
        enrollment_id=enrollment.id,
        course_id=course.id,
        is_completed=enrollment.is_completed,
        completed_at=enrollment.completed_at,
        expires_at=enrollment.expires_at,
        overall_progress_pct=_calc_overall_progress(course, enrollment.progresses),
        lecture_progresses=[LectureProgressItem.model_validate(p) for p in enrollment.progresses],
    )


@router.patch("/lectures/{lecture_id}/progress", response_model=EnrollmentStatus)
def update_lecture_progress(
    lecture_id: int,
    payload: LectureProgressUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> EnrollmentStatus:
    lecture = db.get(Lecture, lecture_id)
    if lecture is None or not lecture.is_active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="강의를 찾을 수 없습니다.")

    # 코스가 비활성으로 바뀌더라도 이미 수강 중이면 진도는 계속 갱신 가능
    course = _get_course_visible_to(db, lecture.course_id, current_user)
    enrollment = _get_enrollment(db, current_user.id, course.id)
    if enrollment is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="수강 등록이 필요합니다.")
    _check_enrollment_access(enrollment)

    progress = next((p for p in enrollment.progresses if p.lecture_id == lecture_id), None)
    is_first_touch = progress is None
    if progress is None:
        progress = LectureProgress(
            enrollment_id=enrollment.id,
            lecture_id=lecture_id,
        )
        db.add(progress)
        enrollment.progresses.append(progress)

    if is_first_touch:
        max_watched_increase = WATCH_PROGRESS_FIRST_TOUCH_ALLOWANCE_SECONDS
    else:
        baseline_at = progress.updated_at
        now = datetime.now(timezone.utc)
        if baseline_at is not None and baseline_at.tzinfo is None:
            baseline_at = baseline_at.replace(tzinfo=timezone.utc)
        elapsed_seconds = max((now - baseline_at).total_seconds(), 0) if baseline_at else 0
        max_watched_increase = elapsed_seconds * WATCH_PROGRESS_MAX_RATE + WATCH_PROGRESS_GRACE_SECONDS
    watched_cap = (progress.watched_seconds or 0) + max_watched_increase

    # 새로 생성된 LectureProgress 는 flush 전까지 column default(0)가 적용되지 않아
    # 속성이 None 인 채로 max() 에 들어가 TypeError → 500 이 발생하던 케이스를 방어.
    progress.watched_seconds = max(
        progress.watched_seconds or 0,
        min(payload.watched_seconds or 0, int(watched_cap)),
    )
    progress.last_position_sec = max(
        progress.last_position_sec or 0, payload.last_position_sec or 0
    )
    # 클라이언트가 영상 메타데이터에서 감지한 duration 은 길이가 아직 비어 있는(0)
    # 강의에만 채운다. 예전엔 "더 길면 늘리기"였는데, 강의를 넘길 때 앞 강의 길이가
    # 실려 와 실제보다 길게 덮어써지고 다시는 줄지 않아, 끝까지 봐도 90% 에 못 미쳐
    # 다음 강의로 넘어가지 못했다(2026-10·11 두 번 발생). 길이 수정은 관리자만.
    if (
        payload.duration_seconds is not None
        and LECTURE_DURATION_SANE_MIN_SECONDS
        <= payload.duration_seconds
        <= LECTURE_DURATION_SANE_MAX_SECONDS
        and not lecture.duration_seconds
    ):
        lecture.duration_seconds = payload.duration_seconds
    if payload.is_completed and not progress.is_completed:
        _check_sequential_unlock(course, lecture, enrollment)
        min_required = (
            lecture.duration_seconds * MIN_LECTURE_WATCH_RATIO
            if lecture.duration_seconds and lecture.duration_seconds > 0
            else MIN_LECTURE_WATCH_SECONDS_FALLBACK
        )
        if progress.watched_seconds < min_required:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                detail="영상을 끝까지 시청해야 완료 처리할 수 있습니다.",
            )
        progress.is_completed = True

    _maybe_complete_enrollment(db, course, enrollment)
    db.commit()
    db.refresh(enrollment)
    return _to_status(course, enrollment)


# ---------- streaming ----------------------------------------------------------


@router.get("/lectures/{lecture_id}/stream-url", response_model=StreamUrlResponse)
def get_stream_url(
    lecture_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> StreamUrlResponse:
    lecture = db.get(Lecture, lecture_id)
    if lecture is None or not lecture.is_active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="강의를 찾을 수 없습니다.")

    enrollment = _get_enrollment(db, current_user.id, lecture.course_id)
    if enrollment is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="수강 등록이 필요합니다.")
    _check_enrollment_access(enrollment)

    url, expires = issue_stream_url(lecture.video_url, lecture.id)
    return StreamUrlResponse(url=url, expires_in=expires)


# ---------- quiz ---------------------------------------------------------------


def _get_course_quiz(db: Session, course_id: int) -> Quiz:
    quiz = db.scalar(
        select(Quiz)
        .where(Quiz.course_id == course_id)
        .options(selectinload(Quiz.questions).selectinload(QuizQuestion.options))
    )
    if quiz is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="퀴즈가 등록되지 않았습니다.")
    return quiz


@router.get("/courses/{course_id}/quiz", response_model=QuizDetail)
def get_quiz(
    course_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> QuizDetail:
    course = _get_course_visible_to(db, course_id, current_user)
    if _get_enrollment(db, current_user.id, course.id) is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="수강 등록이 필요합니다.")

    quiz = _get_course_quiz(db, course.id)
    return QuizDetail(
        quiz_id=quiz.id,
        pass_score=course.quiz_pass_score,
        questions=[
            QuestionItem(
                id=q.id,
                question_text=q.question_text,
                options=[OptionItem(id=o.id, option_text=o.option_text) for o in q.options],
            )
            for q in quiz.questions
        ],
    )


@router.post("/courses/{course_id}/quiz/submit", response_model=QuizResult)
def submit_quiz(
    course_id: int,
    payload: QuizSubmit,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> QuizResult:
    course = _get_course_visible_to(db, course_id, current_user)
    enrollment = _get_enrollment(db, current_user.id, course.id)
    if enrollment is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="수강 등록이 필요합니다.")
    _check_enrollment_access(enrollment)

    quiz = _get_course_quiz(db, course.id)
    questions = quiz.questions
    if not questions:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="등록된 문제가 없습니다.")

    correct_option_ids = {
        q.id: next((o.id for o in q.options if o.is_correct), None) for q in questions
    }

    correct_count = 0
    for q in questions:
        chosen = payload.answers.get(q.id)
        if chosen is not None and chosen == correct_option_ids[q.id]:
            correct_count += 1

    score = int(round(correct_count * 100 / len(questions)))
    is_passed = score >= course.quiz_pass_score

    db.add(QuizAttempt(enrollment_id=enrollment.id, score=score, is_passed=is_passed))

    if is_passed:
        # Re-fetch progresses fresh for completion check, then maybe finalize.
        db.flush()
        _maybe_complete_enrollment(db, course, enrollment)

    db.commit()

    return QuizResult(
        score=score,
        is_passed=is_passed,
        pass_score=course.quiz_pass_score,
        correct_count=correct_count,
        total_count=len(questions),
    )
