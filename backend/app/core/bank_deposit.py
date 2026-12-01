"""직접 무통장입금(회사 통장) — 2026-12 추가.

토스 가상계좌(PaymentMethod.BANK_TRANSFER)와 다른 결제수단(PaymentMethod.DEPOSIT)이다.
손님은 회사 통장으로 직접 보내고, 관리자가 주문 화면에서 「입금 확인」을 누르면
수강이 열린다(orders.bank_confirm). 입금 기한이 지난 주문은 자동 취소한다 —
스케줄러가 없어서 주문 생성·마이페이지·관리자 화면을 열 때마다 정리한다.
"""
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.order import Order, OrderStatus, PaymentMethod

KST = ZoneInfo("Asia/Seoul")


def deposit_account() -> dict | None:
    bank = settings.BANK_DEPOSIT_BANK.strip()
    number = settings.BANK_DEPOSIT_ACCOUNT.strip()
    holder = settings.BANK_DEPOSIT_HOLDER.strip()
    if not (bank and number and holder):
        return None
    return {
        "bank": bank,
        "account_number": number,
        "holder": holder,
        "due_days": settings.BANK_DEPOSIT_DUE_DAYS,
    }


def deposit_due_at(now: datetime | None = None) -> datetime:
    """신청일 포함 N일째 되는 날 23:59:59 KST."""
    now = now or datetime.now(timezone.utc)
    day = now.astimezone(KST).date() + timedelta(days=max(settings.BANK_DEPOSIT_DUE_DAYS, 1) - 1)
    return datetime.combine(day, time(23, 59, 59), tzinfo=KST).astimezone(timezone.utc)


def check_deposit_request(payment_method: PaymentMethod, depositor_name: str | None) -> str | None:
    """무통장입금 주문이면 사용 가능 여부와 입금자명을 확인하고 정리된 입금자명을 돌려준다."""
    if payment_method != PaymentMethod.DEPOSIT:
        return None
    if deposit_account() is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="지금은 무통장입금을 이용할 수 없습니다.")
    name = (depositor_name or "").strip()
    if not name:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail="입금자명을 입력해 주세요.")
    return name[:100]


def apply_deposit(order: Order, depositor_name: str, due: datetime) -> None:
    order.depositor_name = depositor_name
    order.deposit_due_at = due
    order.toss_mid = None


def expire_overdue_deposits(db: Session) -> int:
    """입금 기한이 지난 무통장입금 대기 주문을 취소. 커밋은 호출한 쪽에서."""
    overdue = db.scalars(
        select(Order).where(
            Order.status == OrderStatus.PENDING,
            Order.payment_method == PaymentMethod.DEPOSIT,
            Order.deposit_due_at < datetime.now(timezone.utc),
        )
    ).all()
    for o in overdue:
        o.status = OrderStatus.CANCELLED
    return len(overdue)
