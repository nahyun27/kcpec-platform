"""직접 무통장입금(회사 통장) 결제수단 추가 (2026-12).

Revision ID: 0063
Revises: 0062
Create Date: 2026-12-01
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "0063"
down_revision: Union[str, None] = "0062"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.execute("ALTER TYPE payment_method ADD VALUE IF NOT EXISTS 'deposit'")
    op.add_column("orders", sa.Column("depositor_name", sa.String(100), nullable=True))
    op.add_column("orders", sa.Column("deposit_due_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("orders", "deposit_due_at")
    op.drop_column("orders", "depositor_name")
