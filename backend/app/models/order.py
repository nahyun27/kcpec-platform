import enum
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Enum, ForeignKey, Integer, String, event, false, func, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


class PaymentMethod(str, enum.Enum):
    CARD = "card"
    KAKAOPAY = "kakaopay"
    TOSSPAY = "tosspay"
    PAYCO = "payco"
    LPAY = "lpay"
    SSGPAY = "ssgpay"
    NAVERPAY = "naverpay"
    SAMSUNGPAY = "samsungpay"
    MOBILE_PHONE = "mobile_phone"
    TRANSFER = "transfer"
    # 토스 가상계좌(예전 아임웹 직접 무통장 입금 건도 이 값, toss_payment_key 없음).
    BANK_TRANSFER = "bank_transfer"
    # 직접 무통장입금 — 회사 통장으로 받고 관리자가 입금 확인(2026-12, app/core/bank_deposit.py).
    DEPOSIT = "deposit"


class OrderStatus(str, enum.Enum):
    PENDING = "pending"
    PAID = "paid"
    CANCELLED = "cancelled"
    REFUNDED = "refunded"


class OrderType(str, enum.Enum):
    COURSE = "course"
    COUNSELING = "counseling"


class Order(Base):
    __tablename__ = "orders"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    course_id: Mapped[int] = mapped_column(
        ForeignKey("courses.id", ondelete="CASCADE"), nullable=False, index=True
    )
    order_type: Mapped[OrderType] = mapped_column(
        Enum(OrderType, name="order_type", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
        default=OrderType.COURSE,
        index=True,
    )
    toss_payment_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    payment_method: Mapped[PaymentMethod] = mapped_column(
        Enum(PaymentMethod, name="payment_method", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
    )
    amount: Mapped[int] = mapped_column(Integer, nullable=False)
    # 결제 당시 강의 정가(할인 전) — 나중에 관리자가 강의 가격을 바꿔도 예전
    # 주문의 "정가 대비 할인" 표시가 흔들리지 않도록 주문에 같이 박아둔다.
    # 직접 넣지 않으면 저장 순간 아래 before_insert 훅이 courses.price 로 채운다.
    list_price: Mapped[int | None] = mapped_column(Integer, nullable=True)
    # 결제를 받은(받을) 토스 상점 아이디. NULL 이면 기본 상점 — app/core/toss.py.
    toss_mid: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[OrderStatus] = mapped_column(
        Enum(OrderStatus, name="order_status", values_callable=lambda e: [m.value for m in e]),
        nullable=False,
        default=OrderStatus.PENDING,
        index=True,
    )
    bank_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # 무통장입금(BANK_TRANSFER)을 토스 가상계좌 자동입금확인 방식으로 전환하며
    # 추가 — 주문마다 토스가 발급해주는 고유 계좌 정보. 카드 등 다른 결제수단과
    # 마이그레이션 이전 레거시 무통장입금 주문은 전부 None으로 남는다.
    # va_secret은 나중에 입금완료 웹훅(DEPOSIT_CALLBACK)을 검증하는 값이라
    # API 응답(OrderResponse)에는 절대 포함하지 않는다.
    va_account_number: Mapped[str | None] = mapped_column(String(64), nullable=True)
    va_bank_code: Mapped[str | None] = mapped_column(String(8), nullable=True)
    va_customer_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    va_due_date: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    va_secret: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # 직접 무통장입금(DEPOSIT) — 손님이 적은 입금자명과 입금 기한.
    depositor_name: Mapped[str | None] = mapped_column(String(100), nullable=True)
    deposit_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # 묶음결제(여러 강의를 한 번의 결제로 + 10만원 이상 할인)로 생성된 경우,
    # 같은 결제 세션에 속한 주문들을 하나로 묶어 식별하는 랜덤 토큰.
    # 단일 강의 주문은 None.
    bundle_id: Mapped[str | None] = mapped_column(String(40), nullable=True, index=True)
    # 구속수용자 교육(우편 자료) 신청으로 만들어진 "수용자용" 주문 — 강의 주문·자료
    # 발송비 모두 True. 같은 결제에 함께 담은 신청자 본인 수강/상담 주문은 False.
    # True 인 주문은 온라인 수강 등록을 하지 않고 관리자가 수용자 명의로 수료증을 발급한다.
    detention_inmate: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    # 변호사 사무실 리퍼럴 — 결제 시 의뢰인이 담당 변호사를 선택했으면 기록
    # (10% 할인 적용 근거 + 관리자가 리퍼럴 통계를 볼 수 있게, 2026-10).
    # 정산 목적이 아니라 기록용이라 파트너가 삭제돼도 주문은 남아야 하므로
    # ondelete=SET NULL.
    lawyer_partner_id: Mapped[int | None] = mapped_column(
        ForeignKey("lawyer_partners.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    documents: Mapped[list["IssuedDocument"]] = relationship(
        back_populates="order",
        cascade="all, delete-orphan",
    )


# 주문 생성 위치가 여러 곳(단건·묶음·심리상담·구속수용자 등)이라 각자 정가를
# 넣게 하지 않고 저장 순간 한 군데서 채운다.
@event.listens_for(Order, "before_insert")
def _fill_list_price(_mapper, connection, target: Order) -> None:
    if target.list_price is None and target.course_id is not None:
        target.list_price = connection.execute(
            text("SELECT price FROM courses WHERE id = :id"), {"id": target.course_id}
        ).scalar()


from app.models.document import IssuedDocument  # noqa: E402,F401
